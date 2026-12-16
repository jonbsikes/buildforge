"use server";

import { createClient } from "@/lib/supabase/server";
import { drawDisplayName } from "@/lib/draws";
import { requireAdmin } from "@/lib/auth";
import {
  revalidateAfterDrawAssembly,
  revalidateAfterJournalEntry,
} from "@/lib/cache";
import { getAccountIdMap } from "@/lib/gl/accounts";
import { postJournalEntry } from "@/lib/gl/postEntry";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface DrawableInvoice {
  id: string;
  vendor: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  due_date: string | null;
  amount: number | null;
  file_name: string | null;
  // 'approved' (lender pays vendor) or 'cleared' (already paid out of pocket —
  // the draw reimburses the builder, no vendor check is owed)
  status: string | null;
  project: {
    id: string;
    name: string;
    address: string | null;
    lender_id: string | null;
    lender_name: string | null;
  } | null;
  cost_code: string | null;
  loan_number: string | null;
  // Per-line-item allocation to loans. For single-project invoices this
  // has one entry; for multi-project invoices it has one entry per loan
  // covered by the line items. Sum of amounts equals invoice.amount.
  loan_allocations: { loan_number: string | null; amount: number }[];
  // All project IDs touched by this invoice (header + line items)
  project_ids: string[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const LOCKING_DRAW_STATUSES = ["draft", "submitted", "funding", "funded", "paid"];

// PostgREST filters travel in the request URL. Keep every `.in()` list small
// so the URL can never outgrow the gateway limit (which surfaces as a bare
// "Bad Request") no matter how much invoice/draw history accumulates.
const ID_CHUNK = 100;

function chunkIds(ids: string[]): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) out.push(ids.slice(i, i + ID_CHUNK));
  return out;
}

/**
 * Of the given candidate invoices, returns the ones already linked to any
 * draw — draft, submitted, funding, funded, or paid. An invoice can only ride
 * one draw at a time: including draft/submitted prevents the same invoice from
 * joining two open draws and double-posting DR 1120 / CR 2060 when both are
 * submitted.
 *
 * Scoped to the candidates (the handful of invoices currently flagged
 * pending_draw) rather than loading every invoice ever drawn, so the lookup
 * stays small as history grows.
 */
async function getLockedInvoiceIds(
  supabase: Awaited<ReturnType<typeof createClient>>,
  candidateIds: string[]
): Promise<{ error?: string; locked: Set<string> }> {
  const locked = new Set<string>();
  if (candidateIds.length === 0) return { locked };

  const links: { draw_id: string; invoice_id: string }[] = [];
  for (const ids of chunkIds(candidateIds)) {
    const { data, error } = await supabase
      .from("draw_invoices")
      .select("draw_id, invoice_id")
      .in("invoice_id", ids);
    if (error) return { error: error.message, locked };
    links.push(...(data ?? []));
  }
  if (links.length === 0) return { locked };

  const lockingDrawIds = new Set<string>();
  for (const ids of chunkIds([...new Set(links.map((l) => l.draw_id))])) {
    const { data, error } = await supabase
      .from("loan_draws")
      .select("id")
      .in("id", ids)
      .in("status", LOCKING_DRAW_STATUSES);
    if (error) return { error: error.message, locked };
    for (const d of data ?? []) lockingDrawIds.add(d.id);
  }

  for (const l of links) {
    if (lockingDrawIds.has(l.draw_id)) locked.add(l.invoice_id);
  }
  return { locked };
}

// ---------------------------------------------------------------------------
// getDrawableInvoices
// ---------------------------------------------------------------------------

export async function getDrawableInvoices(): Promise<{
  error?: string;
  invoices?: DrawableInvoice[];
}> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  const { data, error } = await supabase
    .from("invoices")
    .select(`
      id, vendor, invoice_number, invoice_date, due_date, amount, file_name, status,
      projects ( id, name, address, lender_id, contacts ( id, name ) ),
      cost_codes ( code )
    `)
    .in("status", ["approved", "cleared"])
    .eq("pending_draw", true)
    .order("due_date", { ascending: true, nullsFirst: false });
  if (error) return { error: error.message };

  const lockCheck = await getLockedInvoiceIds(supabase, (data ?? []).map((r) => r.id));
  if (lockCheck.error) return { error: lockCheck.error };

  const rows = (data ?? []).filter((r) => !lockCheck.locked.has(r.id));
  const projectIds = [
    ...new Set(
      rows
        .map((r) => (r.projects as { id: string } | null)?.id)
        .filter(Boolean) as string[]
    ),
  ];

  // Load line items so we can allocate per-line-item to the correct loan
  const invoiceIds = rows.map((r) => r.id);
  const lineItemsByInvoice = new Map<string, { project_id: string | null; amount: number | null }[]>();
  if (invoiceIds.length > 0) {
    for (const ids of chunkIds(invoiceIds)) {
      const { data: liRows, error: liErr } = await supabase
        .from("invoice_line_items")
        .select("invoice_id, project_id, amount")
        .in("invoice_id", ids);
      if (liErr) return { error: liErr.message };
      for (const li of liRows ?? []) {
        if (!lineItemsByInvoice.has(li.invoice_id)) lineItemsByInvoice.set(li.invoice_id, []);
        lineItemsByInvoice.get(li.invoice_id)!.push({
          project_id: li.project_id ?? null,
          amount: li.amount ?? null,
        });
      }
    }
  }

  // Widen project ID lookup to include line-item projects (may differ from header)
  const allProjectIds = new Set<string>(projectIds);
  for (const items of lineItemsByInvoice.values()) {
    for (const li of items) {
      if (li.project_id) allProjectIds.add(li.project_id);
    }
  }

  const loanByProject = new Map<string, string>();
  if (allProjectIds.size > 0) {
    const { data: loanRows } = await supabase
      .from("loans")
      .select("project_id, loan_number, created_at")
      .in("project_id", Array.from(allProjectIds))
      .eq("status", "active")
      .order("created_at", { ascending: false });

    for (const l of loanRows ?? []) {
      if (!loanByProject.has(l.project_id)) {
        loanByProject.set(l.project_id, l.loan_number);
      }
    }
  }

  const invoices: DrawableInvoice[] = rows.map((row) => {
    const proj = row.projects as {
      id: string;
      name: string;
      address: string | null;
      lender_id: string | null;
      contacts: { id: string; name: string } | null;
    } | null;
    const cc = row.cost_codes as { code: string } | null;

    // Build per-loan allocations from line items if any exist; otherwise fall
    // back to a single allocation against the header project's loan.
    const lineItems = lineItemsByInvoice.get(row.id) ?? [];
    const allocMap = new Map<string | null, number>();
    if (lineItems.length > 0) {
      for (const li of lineItems) {
        const amt = li.amount ?? 0;
        if (amt === 0) continue;
        const loanNum = li.project_id ? (loanByProject.get(li.project_id) ?? null) : null;
        allocMap.set(loanNum, (allocMap.get(loanNum) ?? 0) + amt);
      }
    }
    if (allocMap.size === 0) {
      const loanNum = proj?.id ? (loanByProject.get(proj.id) ?? null) : null;
      allocMap.set(loanNum, row.amount ?? 0);
    }
    const loan_allocations = Array.from(allocMap, ([loan_number, amount]) => ({ loan_number, amount }));

    const projectIdSet = new Set<string>();
    if (proj?.id) projectIdSet.add(proj.id);
    for (const li of lineItems) {
      if (li.project_id) projectIdSet.add(li.project_id);
    }

    return {
      id: row.id,
      vendor: row.vendor,
      invoice_number: row.invoice_number,
      invoice_date: row.invoice_date,
      due_date: row.due_date,
      amount: row.amount,
      file_name: row.file_name,
      status: row.status,
      project: proj
        ? {
            id: proj.id,
            name: proj.name,
            address: proj.address ?? null,
            lender_id: proj.lender_id,
            lender_name: proj.contacts?.name ?? null,
          }
        : null,
      cost_code: cc?.code ?? null,
      loan_number: proj?.id ? (loanByProject.get(proj.id) ?? null) : null,
      loan_allocations,
      project_ids: Array.from(projectIdSet),
    };
  });

  return { invoices };
}

// ---------------------------------------------------------------------------
// createDraw
// Server-side: queries all qualifying invoices for the lender automatically.
// ---------------------------------------------------------------------------

export async function createDraw(
  lenderId: string,
  selectedInvoiceIds?: string[]
): Promise<{ error?: string; drawId?: string }> {
  const adminCheck = await requireAdmin();
  if (!adminCheck.authorized) return { error: adminCheck.error };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  // Find project IDs with active loans from this lender
  const { data: lenderLoans, error: loansErr } = await supabase
    .from("loans")
    .select("project_id")
    .eq("lender_id", lenderId)
    .eq("status", "active");
  if (loansErr) return { error: loansErr.message };

  const projectIds = (lenderLoans ?? []).map((l) => l.project_id);
  if (projectIds.length === 0) return { error: "No active loans found for this lender" };

  const lenderProjectIds = new Set(projectIds);

  // Start from the invoices currently flagged for a draw (a small set), then
  // narrow in code. Filtering the other way round — sending every historical
  // line-item invoice ID and every already-drawn invoice ID as URL filters —
  // grows with history until the request is rejected as "Bad Request".
  const { data: candidates, error: invErr } = await supabase
    .from("invoices")
    .select("id, amount, project_id")
    .in("status", ["approved", "cleared"])
    .eq("pending_draw", true);
  if (invErr) return { error: invErr.message };

  const candidateIds = (candidates ?? []).map((r) => r.id);

  // Exclude invoices already riding another draw
  const lockCheck = await getLockedInvoiceIds(supabase, candidateIds);
  if (lockCheck.error) return { error: lockCheck.error };

  // An invoice qualifies if its header project OR any line item belongs to one
  // of this lender's projects (multi-project invoices may have a different
  // dominant project)
  const lineItemMatch = new Set<string>();
  for (const ids of chunkIds(candidateIds)) {
    const { data: liRows, error: liErr } = await supabase
      .from("invoice_line_items")
      .select("invoice_id, project_id")
      .in("invoice_id", ids);
    if (liErr) return { error: liErr.message };
    for (const li of liRows ?? []) {
      if (li.project_id && lenderProjectIds.has(li.project_id)) lineItemMatch.add(li.invoice_id);
    }
  }

  const invRows = (candidates ?? []).filter(
    (r) =>
      !lockCheck.locked.has(r.id) &&
      ((r.project_id != null && lenderProjectIds.has(r.project_id)) || lineItemMatch.has(r.id))
  );
  if (invRows.length === 0) {
    return { error: "No qualifying invoices found for this lender" };
  }

  // If specific invoices were selected, filter to only those
  const qualifiedRows = selectedInvoiceIds && selectedInvoiceIds.length > 0
    ? invRows.filter((r) => selectedInvoiceIds.includes(r.id))
    : invRows;

  if (qualifiedRows.length === 0) {
    return { error: "No selected invoices qualify for this draw" };
  }

  const invoiceIds = qualifiedRows.map((r) => r.id);
  const total = qualifiedRows.reduce((s, r) => s + (r.amount ?? 0), 0);

  if (total <= 0) {
    return { error: "Draw total must be greater than zero" };
  }

  // Next draw number
  const { data: maxRow } = await supabase
    .from("loan_draws")
    .select("draw_number")
    .order("draw_number", { ascending: false })
    .limit(1)
    .maybeSingle();
  const drawNumber = (maxRow?.draw_number ?? 0) + 1;

  const drawDate = new Date().toISOString().split("T")[0];

  const { data: draw, error: drawErr } = await supabase
    .from("loan_draws")
    .insert({
      lender_id: lenderId,
      loan_id: null,
      project_id: null,
      draw_number: drawNumber,
      draw_date: drawDate,
      total_amount: total,
      status: "draft",
    })
    .select("id")
    .single();

  if (drawErr || !draw) return { error: drawErr?.message ?? "Failed to create draw" };

  const { error: linkErr } = await supabase
    .from("draw_invoices")
    .insert(invoiceIds.map((id) => ({ draw_id: draw.id, invoice_id: id })));
  if (linkErr) return { error: linkErr.message };

  revalidateAfterDrawAssembly(draw.id);
  return { drawId: draw.id };
}

// ---------------------------------------------------------------------------
// removeInvoiceFromDraw
// Allowed only for draft draws.
// ---------------------------------------------------------------------------

export async function removeInvoiceFromDraw(
  drawId: string,
  invoiceId: string
): Promise<{ error?: string }> {
  const adminCheck = await requireAdmin();
  if (!adminCheck.authorized) return { error: adminCheck.error };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  const { data: draw } = await supabase
    .from("loan_draws")
    .select("status, total_amount")
    .eq("id", drawId)
    .single();

  if (!draw) return { error: "Draw not found" };
  if (draw.status === "funded" || draw.status === "paid" || draw.status === "funding") return { error: "Cannot modify a funded or paid draw" };
  if (draw.status === "submitted") return { error: "Cannot remove invoices from a submitted draw. Revert the draw to draft first." };

  const { error } = await supabase
    .from("draw_invoices")
    .delete()
    .eq("draw_id", drawId)
    .eq("invoice_id", invoiceId);

  if (error) return { error: error.message };

  // Recalculate total
  const { data: remaining } = await supabase
    .from("draw_invoices")
    .select("invoices ( amount )")
    .eq("draw_id", drawId);

  const newTotal = (remaining ?? []).reduce((s, r) => {
    const inv = r.invoices as { amount: number } | null;
    return s + (inv?.amount ?? 0);
  }, 0);

  await supabase
    .from("loan_draws")
    .update({ total_amount: newTotal })
    .eq("id", drawId);

  revalidateAfterDrawAssembly(drawId);
  return {};
}

// ---------------------------------------------------------------------------
// deleteDraw
// Only allowed for draft draws. Removes draw_invoices links and the draw itself.
// ---------------------------------------------------------------------------

export async function deleteDraw(drawId: string): Promise<{ error?: string }> {
  const adminCheck = await requireAdmin();
  if (!adminCheck.authorized) return { error: adminCheck.error };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  const { data: draw } = await supabase
    .from("loan_draws")
    .select("status")
    .eq("id", drawId)
    .single();

  if (!draw) return { error: "Draw not found" };
  if (draw.status !== "draft") return { error: "Only draft draws can be deleted" };

  // Remove linked invoices first
  const { error: linkErr } = await supabase
    .from("draw_invoices")
    .delete()
    .eq("draw_id", drawId);
  if (linkErr) return { error: linkErr.message };

  // Delete the draw
  const { error } = await supabase
    .from("loan_draws")
    .delete()
    .eq("id", drawId);
  if (error) return { error: error.message };

  revalidateAfterDrawAssembly();
  return {};
}

// ---------------------------------------------------------------------------
// submitDraw
// ---------------------------------------------------------------------------

export async function submitDraw(drawId: string): Promise<{ error?: string }> {
  const adminCheck = await requireAdmin();
  if (!adminCheck.authorized) return { error: adminCheck.error };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  const { data: draw } = await supabase
    .from("loan_draws")
    .select(`id, draw_number, draw_date, total_amount, status, lender_id, project_id, contacts ( name )`)
    .eq("id", drawId)
    .single();

  if (!draw || draw.status !== "draft") {
    return { error: "Only draft draws can be submitted" };
  }

  const { error } = await supabase
    .from("loan_draws")
    .update({ status: "submitted" })
    .eq("id", drawId);

  if (error) return { error: error.message };

  // Post JE: DR Due from Lender (1120) / CR Draws Pending Funding (2060)
  //
  // The loan balance must NOT increase at submission — the money hasn't arrived yet.
  // We credit the transitory "Draws Pending Funding" (2060) account instead.
  // When the draw is funded, a second JE clears 2060 into per-loan Loan Payable (220x),
  // which is when the loan balance legitimately increases.
  const lender = draw.contacts as { name: string } | null;
  const lenderName = lender?.name ?? "Unknown Lender";
  const displayName = drawDisplayName(draw.draw_date);

  const accounts = await getAccountIdMap(supabase, ["1120", "2060"]);
  const acct1120 = accounts.get("1120");
  const acct2060 = accounts.get("2060");

  if (acct1120 && acct2060 && draw.total_amount > 0) {
    const jeResult = await postJournalEntry(
      supabase,
      {
        entry_date: new Date().toISOString().split("T")[0],
        reference: `DRAW-SUB-${drawId.slice(0, 8)}`,
        description: `Draw submitted — ${displayName} — ${lenderName}`,
        status: "posted",
        source_type: "loan_draw",
        source_id: draw.id,
        user_id: user.id,
      },
      [
        {
          account_id: acct1120,
          project_id: null,
          description: `Due from Lender — ${displayName} — ${lenderName}`,
          debit: draw.total_amount,
          credit: 0,
        },
        {
          account_id: acct2060,
          project_id: null,
          description: `Draws Pending Funding — ${displayName} — ${lenderName}`,
          debit: 0,
          credit: draw.total_amount,
        },
      ]
    );
    if (jeResult.error) {
      return { error: `Failed to post journal entry: ${jeResult.error}` };
    }
  }

  revalidateAfterJournalEntry({ drawId });
  return {};
}

// ---------------------------------------------------------------------------
// fundDraw
// Posts GL entry (debit Cash / credit Construction Loan Payable).
// ---------------------------------------------------------------------------

export async function fundDraw(drawId: string): Promise<{ error?: string }> {
  const adminCheck = await requireAdmin();
  if (!adminCheck.authorized) return { error: adminCheck.error };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  const { data: draw } = await supabase
    .from("loan_draws")
    .select(`id, draw_number, draw_date, total_amount, status, lender_id, contacts ( name )`)
    .eq("id", drawId)
    .single();

  if (!draw) return { error: "Draw not found" };
  if (draw.status !== "submitted") {
    return {
      error:
        draw.status === "funding"
          ? "This draw is already being funded by another request"
          : "Only submitted draws can be marked as funded",
    };
  }

  // Atomicity model: claim the draw FIRST with a conditional 'submitted' →
  // 'funding' transition (concurrent calls race on that UPDATE — the loser
  // claims 0 rows and exits before posting anything), then post all JEs and
  // side effects, then flip 'funding' → 'funded' as the commit point. Any
  // failure reverts to 'submitted' so the user can retry without DB surgery.

  // Post JEs for funding event:
  //   (a) DR Cash (1000) / CR Due from Lender (1120)  — cash arrived, receivable cleared
  //   (b) DR Draws Pending Funding (2060) / CR per-loan Loan Payable (220x) — loan balance
  //       increases NOW (not at submission)
  const lender = draw.contacts as { name: string } | null;
  const lenderName = lender?.name ?? "Unknown Lender";
  const displayName = drawDisplayName(draw.draw_date);
  const today = new Date().toISOString().split("T")[0];

  const accounts = await getAccountIdMap(supabase, ["1000", "1120", "1210", "1230", "2000", "2060", "2100", "6900"]);

  const acct1000 = accounts.get("1000");
  const acct1120 = accounts.get("1120");
  const acct1210 = accounts.get("1210");
  const acct1230 = accounts.get("1230");
  const acct2000 = accounts.get("2000");
  const acct2060 = accounts.get("2060");
  const acct6900 = accounts.get("6900");
  const fallbackLoanPayableId = accounts.get("2100");

  // Missing GL accounts are a hard error — never silently skip a funding JE.
  if (!acct1000 || !acct1120 || !acct1210 || !acct1230 || !acct2000 || !acct2060) {
    return { error: "Required GL accounts (1000, 1120, 1210, 1230, 2000, 2060) not found. Check chart of accounts." };
  }

  // Retry guard: if a prior funding attempt posted JEs but crashed before the
  // status flip, re-running would double-post and double-increment loan
  // balances. Surface it instead of retrying blind.
  const { data: priorFund } = await supabase
    .from("journal_entries")
    .select("id")
    .eq("reference", `DRAW-FUND-${drawId.slice(0, 8)}`)
    .eq("status", "posted")
    .limit(1);
  if (priorFund && priorFund.length > 0) {
    return { error: "A funding journal entry already exists for this draw — review the GL before retrying." };
  }

  // Claim: submitted → funding (race-safe; the losing concurrent call gets 0 rows)
  const { data: claimedDraw, error: claimErr } = await supabase
    .from("loan_draws")
    .update({ status: "funding" })
    .eq("id", drawId)
    .eq("status", "submitted")
    .select("id");

  if (claimErr) return { error: claimErr.message };
  if (!claimedDraw || claimedDraw.length === 0) {
    return { error: "Draw is no longer in submitted status — another request may be funding it." };
  }

  // Reverts the claim so the user can retry from 'submitted' after a failure.
  const revertClaim = async () => {
    await supabase
      .from("loan_draws")
      .update({ status: "submitted" })
      .eq("id", drawId)
      .eq("status", "funding");
  };

  // Load all invoices in this draw (needed for both WIP/AP and loan balance update)
  const { data: drawInvoiceDetails } = await supabase
    .from("draw_invoices")
    .select(`
      invoice_id,
      invoices (
        id, amount, vendor, invoice_number, project_id, wip_ap_posted,
        projects ( project_type )
      )
    `)
    .eq("draw_id", drawId);

  // Load line items for all invoices in this draw — used to split amounts
  // across projects (and thus loans) for multi-project invoices.
  const allInvoiceIds = (drawInvoiceDetails ?? [])
    .map((di) => (di.invoices as { id: string } | null)?.id)
    .filter(Boolean) as string[];
  type DrawLineItem = {
    invoice_id: string;
    project_id: string | null;
    amount: number | null;
  };
  const lineItemsByInvoice = new Map<string, DrawLineItem[]>();
  if (allInvoiceIds.length > 0) {
    const { data: liRows } = await supabase
      .from("invoice_line_items")
      .select("invoice_id, project_id, amount")
      .in("invoice_id", allInvoiceIds);
    for (const li of (liRows ?? []) as DrawLineItem[]) {
      if (!lineItemsByInvoice.has(li.invoice_id)) lineItemsByInvoice.set(li.invoice_id, []);
      lineItemsByInvoice.get(li.invoice_id)!.push(li);
    }
  }

  // Build per-project amount totals from line items where available, otherwise
  // fall back to the invoice's header project. This is the source of truth
  // for loan balance JE credits and loans.current_balance updates.
  const projectAmountsForLoan = new Map<string, number>();
  let untiedAmount = 0; // amount with no project (header null AND no line-item project)
  for (const di of drawInvoiceDetails ?? []) {
    const inv = di.invoices as { id: string; project_id: string | null; amount: number | null } | null;
    if (!inv || !inv.amount) continue;
    const lineItems = lineItemsByInvoice.get(inv.id) ?? [];
    if (lineItems.length > 0) {
      for (const li of lineItems) {
        const amt = li.amount ?? 0;
        if (amt === 0) continue;
        const pid = li.project_id ?? inv.project_id ?? null;
        if (pid) {
          projectAmountsForLoan.set(pid, (projectAmountsForLoan.get(pid) ?? 0) + amt);
        } else {
          untiedAmount += amt;
        }
      }
    } else if (inv.project_id) {
      projectAmountsForLoan.set(
        inv.project_id,
        (projectAmountsForLoan.get(inv.project_id) ?? 0) + inv.amount
      );
    } else {
      untiedAmount += inv.amount;
    }
  }

  if (acct1000 && acct1120) {
    // Cash and 1120 are company-level (not project-specific) — project_id: null
    const cashResult = await postJournalEntry(
      supabase,
      {
        entry_date: today,
        reference: `DRAW-FUND-${drawId.slice(0, 8)}`,
        description: `Draw funded — ${displayName} — ${lenderName}`,
        status: "posted",
        source_type: "loan_draw",
        source_id: draw.id,
        user_id: user!.id,
      },
      [
        {
          account_id: acct1000,
          project_id: null,
          description: `Cash received — ${displayName} — ${lenderName}`,
          debit: draw.total_amount,
          credit: 0,
        },
        {
          account_id: acct1120,
          project_id: null,
          description: `Clear Due from Lender — ${displayName} — ${lenderName}`,
          debit: 0,
          credit: draw.total_amount,
        },
      ]
    );

    if (cashResult.error) {
      await revertClaim();
      return { error: `Cash JE posting failed: ${cashResult.error}` };
    }
  }

  // Step 3b: Clear Draws Pending Funding (2060) → per-loan Loan Payable (220x)
  // Per-line-item project allocation (projectAmountsForLoan computed above):
  // each project's share credits that project's specific COA account. This is
  // when the loan balance legitimately increases. Multi-project invoices split
  // correctly across loans.
  if (acct2060 && drawInvoiceDetails && drawInvoiceDetails.length > 0) {
    // Look up per-loan COA accounts for these projects
    const pIds = [...projectAmountsForLoan.keys()];
    const loanCOAMap = new Map<string, string>(); // project_id → coa_account_id
    if (pIds.length > 0 && draw.lender_id) {
      const { data: loanRows } = await supabase
        .from("loans")
        .select("project_id, coa_account_id")
        .eq("lender_id", draw.lender_id)
        .in("project_id", pIds)
        .eq("status", "active");
      for (const loan of loanRows ?? []) {
        if (loan.project_id && loan.coa_account_id) {
          loanCOAMap.set(loan.project_id, loan.coa_account_id);
        }
      }
    }

    // Group credited amounts by COA account (unmapped → fallback 2100)
    const coaAmounts = new Map<string, number>();
    let unmapped = untiedAmount;
    for (const [pId, amt] of projectAmountsForLoan) {
      const coaId = loanCOAMap.get(pId);
      if (coaId) {
        coaAmounts.set(coaId, (coaAmounts.get(coaId) ?? 0) + amt);
      } else {
        unmapped += amt;
      }
    }
    if (unmapped > 0 && fallbackLoanPayableId) {
      coaAmounts.set(fallbackLoanPayableId, (coaAmounts.get(fallbackLoanPayableId) ?? 0) + unmapped);
    }

    if (coaAmounts.size > 0) {
      const loanJeLines: {
        account_id: string;
        project_id: string | null;
        description: string;
        debit: number;
        credit: number;
      }[] = [
        // Single debit: clear the Draws Pending Funding account
        {
          account_id: acct2060,
          project_id: null,
          description: `Clear Draws Pending Funding — ${displayName} — ${lenderName}`,
          debit: draw.total_amount,
          credit: 0,
        },
      ];
      // Per-loan credits to each specific loan payable account
      for (const [coaId, creditAmount] of coaAmounts) {
        loanJeLines.push({
          account_id: coaId,
          project_id: null,
          description: `Loan Payable — ${displayName} — ${lenderName}`,
          debit: 0,
          credit: creditAmount,
        });
      }
      const loanResult = await postJournalEntry(
        supabase,
        {
          entry_date: today,
          reference: `DRAW-LOAN-${drawId.slice(0, 8)}`,
          description: `Loan balance recognized — ${displayName} — ${lenderName}`,
          status: "posted",
          source_type: "loan_draw",
          source_id: draw.id,
          user_id: user!.id,
        },
        loanJeLines
      );
      if (loanResult.error) {
        await revertClaim();
        return { error: `Loan JE posting failed: ${loanResult.error}` };
      }
    }
  }

  // Step 3d: Post WIP/AP JEs — skip invoices that already had WIP/AP posted at approval
  // (wip_ap_posted = true means approveInvoice already handled it).
  // Now reads line items per invoice to get per-project WIP account mapping.
  if (acct1210 && acct1230 && acct2000) {
    type InvDetail = {
      id: string;
      amount: number | null;
      vendor: string | null;
      invoice_number: string | null;
      project_id: string | null;
      wip_ap_posted: boolean | null;
      projects: { project_type: string } | null;
    };

    const wipLines: {
      account_id: string;
      project_id: string | null;
      description: string;
      debit: number;
      credit: number;
    }[] = [];
    let totalWip = 0;
    const newlyPostedInvoiceIds: string[] = [];

    // Collect invoice IDs that need WIP posting
    const needsWipInvoiceIds: string[] = [];
    for (const di of drawInvoiceDetails ?? []) {
      const inv = di.invoices as InvDetail | null;
      if (!inv || !inv.amount) continue;
      if (inv.wip_ap_posted) continue;
      needsWipInvoiceIds.push(inv.id);
      newlyPostedInvoiceIds.push(inv.id);
    }

    // Load line items for invoices that need WIP posting
    if (needsWipInvoiceIds.length > 0) {
      const { data: drawLineItems } = await supabase
        .from("invoice_line_items")
        .select("invoice_id, amount, project_id, projects ( project_type )")
        .in("invoice_id", needsWipInvoiceIds);

      // Index line items by invoice_id for fallback detection
      const lineItemsForWip = new Map<string, typeof drawLineItems>();
      for (const li of drawLineItems ?? []) {
        if (!lineItemsForWip.has(li.invoice_id)) lineItemsForWip.set(li.invoice_id, []);
        lineItemsForWip.get(li.invoice_id)!.push(li);
      }

      // Build debit lines from line items (per project), with fallback for
      // invoices that have no line items in invoice_line_items.
      for (const invId of needsWipInvoiceIds) {
        const parentDi = (drawInvoiceDetails ?? []).find(d => (d.invoices as InvDetail | null)?.id === invId);
        const parentInv = parentDi?.invoices as InvDetail | null;
        const invLabel = parentInv ? [parentInv.vendor, parentInv.invoice_number].filter(Boolean).join(" — Inv #") : "Construction cost";

        const items = lineItemsForWip.get(invId) ?? [];
        if (items.length > 0) {
          // Use line items
          for (const li of items) {
            if (!li.amount || li.amount <= 0) continue;
            const projType = (li.projects as { project_type: string } | null)?.project_type ?? null;
            const isLandDev = projType === "land_development";
            const debitAcctId = !li.project_id ? (acct6900 ?? acct1210) : (isLandDev ? acct1230 : acct1210);

            wipLines.push({
              account_id: debitAcctId,
              project_id: li.project_id ?? null,
              description: invLabel,
              debit: li.amount,
              credit: 0,
            });
          }
        } else if (parentInv && parentInv.amount) {
          // Fallback: no line items — use header amount/project/type
          const projType = parentInv.projects?.project_type ?? null;
          const isLandDev = projType === "land_development";
          const debitAcctId = !parentInv.project_id
            ? (acct6900 ?? acct1210)
            : (isLandDev ? acct1230 : acct1210);

          wipLines.push({
            account_id: debitAcctId,
            project_id: parentInv.project_id ?? null,
            description: invLabel,
            debit: parentInv.amount,
            credit: 0,
          });
        }
      }
    }

    // Compute totalWip from the actual debit lines to ensure debits = credits
    totalWip = wipLines.reduce((s, l) => s + l.debit, 0);

    if (wipLines.length > 0 && totalWip > 0) {
      const wipResult = await postJournalEntry(
        supabase,
        {
          entry_date: today,
          reference: `DRAW-WIP-${drawId.slice(0, 8)}`,
          description: `Construction costs — ${displayName} — ${lenderName}`,
          status: "posted",
          source_type: "loan_draw",
          source_id: draw.id,
          user_id: user!.id,
        },
        [
          ...wipLines,
          {
            account_id: acct2000,
            project_id: null,
            description: `Accounts Payable — ${displayName} — ${lenderName}`,
            debit: 0,
            credit: totalWip,
          },
        ]
      );

      if (wipResult.error) {
        await revertClaim();
        return { error: `WIP/AP JE posting failed: ${wipResult.error}` };
      }
      // Mark these invoices so they won't be double-posted if touched again
      if (newlyPostedInvoiceIds.length > 0) {
        const { error: flagErr } = await supabase
          .from("invoices")
          .update({ wip_ap_posted: true })
          .in("id", newlyPostedInvoiceIds);
        if (flagErr) {
          await revertClaim();
          return { error: `Failed to flag invoices as posted: ${flagErr.message}` };
        }
      }
    }
  }

  // Step 3e: Update each loan's current_balance by the funded amount per
  // project (sourced from line items so multi-project invoices split correctly).
  if (draw.lender_id && projectAmountsForLoan.size > 0) {
    for (const [projectId, fundedAmt] of projectAmountsForLoan) {
      const { data: loan } = await supabase
        .from("loans")
        .select("id, current_balance")
        .eq("project_id", projectId)
        .eq("lender_id", draw.lender_id)
        .eq("status", "active")
        .maybeSingle();

      if (loan) {
        const { error: balErr } = await supabase
          .from("loans")
          .update({ current_balance: (loan.current_balance ?? 0) + fundedAmt })
          .eq("id", loan.id);
        if (balErr) {
          await revertClaim();
          return { error: `Failed to update loan balance: ${balErr.message}` };
        }
      }
    }
  }

  // Step 3f: Lock invoices in this draw (mark pending_draw = false to prevent re-draw).
  // Done after JEs post successfully so a JE failure leaves pending_draw alone and
  // the user can retry fundDraw without manually re-flagging invoices.
  const lockIds = (drawInvoiceDetails ?? [])
    .map((di) => (di.invoices as { id: string } | null)?.id)
    .filter(Boolean) as string[];
  if (lockIds.length > 0) {
    const { error: lockErr } = await supabase
      .from("invoices")
      .update({ pending_draw: false })
      .in("id", lockIds);
    if (lockErr) {
      await revertClaim();
      return { error: `Failed to lock invoices: ${lockErr.message}` };
    }
  }

  // Step 4: Create vendor_payment records (one per vendor) so the user can
  // write individual checks and mark them paid.
  const { data: allDrawInvoices } = await supabase
    .from("draw_invoices")
    .select(`invoice_id, invoices ( id, vendor, vendor_id, amount, status )`)
    .eq("draw_id", drawId);

  type VendorGroup = {
    vendor_id: string | null;
    vendor_name: string;
    amount: number;
    invoice_ids: string[];
  };

  const vendorMap = new Map<string, VendorGroup>();
  for (const di of allDrawInvoices ?? []) {
    const inv = di.invoices as {
      id: string;
      vendor: string | null;
      vendor_id: string | null;
      amount: number | null;
      status: string | null;
    } | null;
    if (!inv) continue;
    // Invoices already paid out of pocket (released/cleared) are reimbursements —
    // the draw repays the builder, not the vendor, so no check is owed.
    if (inv.status === "released" || inv.status === "cleared") continue;
    // Key by vendor_id when available, otherwise by name to group correctly.
    const key = inv.vendor_id ?? `name:${inv.vendor ?? "Unknown"}`;
    if (!vendorMap.has(key)) {
      vendorMap.set(key, {
        vendor_id: inv.vendor_id ?? null,
        vendor_name: inv.vendor ?? "Unknown Vendor",
        amount: 0,
        invoice_ids: [],
      });
    }
    const g = vendorMap.get(key)!;
    g.amount += inv.amount ?? 0;
    g.invoice_ids.push(inv.id);
  }

  for (const [, group] of vendorMap) {
    const { data: vp, error: vpInsertErr } = await supabase
      .from("vendor_payments")
      .insert({
        draw_id: drawId,
        vendor_id: group.vendor_id,
        vendor_name: group.vendor_name,
        amount: group.amount,
        status: "pending",
      })
      .select("id")
      .single();

    if (vpInsertErr || !vp) {
      await revertClaim();
      return { error: `Failed to create vendor payment record for ${group.vendor_name}: ${vpInsertErr?.message ?? "unknown error"}` };
    }

    const { error: vpiErr } = await supabase
      .from("vendor_payment_invoices")
      .insert(
        group.invoice_ids.map((invoice_id) => ({
          vendor_payment_id: vp.id,
          invoice_id,
        }))
      );
    if (vpiErr) {
      await revertClaim();
      return { error: `Failed to link invoices to vendor payment for ${group.vendor_name}: ${vpiErr.message}` };
    }
  }

  // Final commit: flip 'funding' → 'funded'. If every invoice in the draw was
  // already paid out of pocket (a pure reimbursement draw), there are no vendor
  // checks to write, so the draw is fully settled — close it straight to 'paid'.
  const finalStatus = vendorMap.size === 0 ? "paid" : "funded";
  const { data: flipped, error: flipErr } = await supabase
    .from("loan_draws")
    .update({ status: finalStatus })
    .eq("id", drawId)
    .eq("status", "funding")
    .select("id");

  if (flipErr) return { error: `Funding complete but status flip failed: ${flipErr.message}` };
  if (!flipped || flipped.length === 0) {
    return {
      error: "Draw status changed during funding — review GL before taking further action",
    };
  }

  revalidateAfterJournalEntry({ drawId });
  return {};
}

// ---------------------------------------------------------------------------
// markVendorPaymentPaid
// Called when the user writes a check to a vendor and records the check
// number / date.  Posts a GL entry (Dr AP / Cr Cash) and marks the vendor's
// invoices as paid.  When every vendor payment for the draw is paid the draw
// is automatically closed.
// ---------------------------------------------------------------------------

export async function markVendorPaymentPaid(
  vendorPaymentId: string,
  checkNumber: string,
  paymentDate: string,
  discountTaken?: number,
  // Optional vendor credits to apply against this check. Each credit's
  // standalone DR AP balance gets cleared via a CR AP line; the check
  // is written for the net (vp.amount − discount − sum(credits)).
  creditApplications?: Array<{ credit_id: string; amount: number }>
): Promise<{ error?: string }> {
  const adminCheck = await requireAdmin();
  if (!adminCheck.authorized) return { error: adminCheck.error };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  // Load the vendor payment record
  const { data: vp } = await supabase
    .from("vendor_payments")
    .select("id, draw_id, vendor_id, vendor_name, amount, status")
    .eq("id", vendorPaymentId)
    .single();

  if (!vp) return { error: "Vendor payment not found" };
  if (vp.status === "paid") return { error: "This vendor has already been paid" };

  if (!paymentDate) return { error: "Payment date is required" };

  const discount = discountTaken && discountTaken > 0 ? discountTaken : 0;

  // Validate credit applications BEFORE any write so we don't half-commit.
  type ValidCredit = { credit_id: string; amount: number };
  const validCredits: ValidCredit[] = [];
  let creditsTotal = 0;
  if (creditApplications && creditApplications.length > 0) {
    if (!vp.vendor_id) {
      return { error: "Cannot apply credits — vendor payment has no vendor reference." };
    }
    for (const app of creditApplications) {
      if (!app.credit_id || !app.amount || app.amount <= 0) continue;
      const { data: c } = await supabase
        .from("vendor_credits")
        .select("id, vendor_id, amount, applied_amount, status")
        .eq("id", app.credit_id)
        .single();
      if (!c) return { error: `Credit ${app.credit_id} not found` };
      if (c.vendor_id !== vp.vendor_id) {
        return { error: "Credit does not belong to this vendor." };
      }
      if (c.status !== "available") {
        return { error: "One or more selected credits are no longer available." };
      }
      const remaining = Number(c.amount) - Number(c.applied_amount ?? 0);
      if (app.amount - remaining > 0.005) {
        return { error: `Cannot apply $${app.amount.toFixed(2)} — credit only has $${remaining.toFixed(2)} remaining.` };
      }
      validCredits.push({ credit_id: c.id, amount: app.amount });
      creditsTotal += app.amount;
    }
    if (creditsTotal - (vp.amount - discount) > 0.005) {
      return {
        error: `Credits applied ($${creditsTotal.toFixed(2)}) exceed payment net of discount ($${(vp.amount - discount).toFixed(2)}).`,
      };
    }
  }

  // Load linked invoices BEFORE any write and require every one to be
  // 'approved' (mirrors createPayment's prerequisite guard). An invoice
  // already released from the AP tab would otherwise get a SECOND
  // DR 2000 / CR 2050 when Mark Vendor Paid is clicked.
  const { data: links } = await supabase
    .from("vendor_payment_invoices")
    .select("invoice_id")
    .eq("vendor_payment_id", vendorPaymentId);

  const invoiceIds = (links ?? []).map((l) => l.invoice_id);

  type PriorInvoice = { id: string; status: string; invoice_number: string | null; payment_method: string | null };
  let priorInvoices: PriorInvoice[] = [];
  if (invoiceIds.length > 0) {
    const { data: linkedInvoices } = await supabase
      .from("invoices")
      .select("id, status, invoice_number, payment_method")
      .in("id", invoiceIds);
    priorInvoices = (linkedInvoices ?? []) as PriorInvoice[];
    const notApproved = priorInvoices.filter((i) => i.status !== "approved");
    if (notApproved.length > 0) {
      const refs = notApproved
        .map((i) => `${i.invoice_number ?? i.id.slice(0, 8)} ('${i.status}')`)
        .join(", ");
      return {
        error: `Only approved invoices can be paid — paying again would double-post AP. Blocked: ${refs}`,
      };
    }
  }

  // If discount was taken, distribute it across the linked invoices and
  // determine which WIP accounts to credit back. Computation only — the
  // per-invoice discount_taken writes are deferred until after the JEs post.
  let totalDiscount = discount;
  type DiscountByWip = { accountNumber: string; projectId: string | null; amount: number };
  const discountsByWip: DiscountByWip[] = [];
  const discountWrites: { id: string; share: number }[] = [];

  if (discount > 0 && invoiceIds.length > 0) {
    // Load invoice details to determine per-invoice WIP account
    const { data: invoices } = await supabase
      .from("invoices")
      .select("id, total_amount, amount, project_id, projects ( project_type )")
      .in("id", invoiceIds);

    if (invoices && invoices.length > 0) {
      // Calculate total invoice amount for pro-rata distribution
      const totalInvAmt = invoices.reduce(
        (s, inv) => s + ((inv.total_amount ?? inv.amount ?? 0) as number), 0
      );

      let distributed = 0;
      for (let i = 0; i < invoices.length; i++) {
        const inv = invoices[i];
        const invAmt = (inv.total_amount ?? inv.amount ?? 0) as number;
        // Pro-rata share; last invoice gets remainder to avoid rounding issues
        const share = i === invoices.length - 1
          ? totalDiscount - distributed
          : Math.round((invAmt / totalInvAmt) * totalDiscount * 100) / 100;
        distributed += share;

        if (share > 0) {
          discountWrites.push({ id: inv.id, share });

          const projType = (inv.projects as { project_type: string } | null)?.project_type;
          const wipAcct = !inv.project_id
            ? "6900"
            : projType === "land_development"
            ? "1230"
            : "1210";

          discountsByWip.push({
            accountNumber: wipAcct,
            projectId: inv.project_id ?? null,
            amount: share,
          });
        }
      }
    }
  }

  const netAmount = vp.amount - totalDiscount - creditsTotal;

  // Guard: if a discount was requested but couldn't be allocated to any WIP
  // account (e.g. no linked invoices were found), abort before posting any JE
  // — otherwise AP would be under-cleared by the discount amount.
  if (totalDiscount > 0 && discountsByWip.length === 0) {
    return {
      error: "Discount was specified but could not be allocated to any invoice — aborting",
    };
  }

  // Post GL entry: DR Accounts Payable (2000) / CR Checks Issued - Outstanding (2050)
  // With discount: also CR WIP/CIP for the discount portion
  const glAccountNumbers = ["2000", "2050"];
  if (totalDiscount > 0) {
    for (const d of discountsByWip) {
      if (!glAccountNumbers.includes(d.accountNumber)) glAccountNumbers.push(d.accountNumber);
    }
  }

  const accounts = await getAccountIdMap(supabase, glAccountNumbers);

  const acct2000 = accounts.get("2000");
  const acct2050 = accounts.get("2050");

  const checkRef = checkNumber?.trim()
    ? `Check #${checkNumber.trim()}`
    : `VPmt-${vendorPaymentId.slice(0, 8)}`;

  if (!acct2000 || !acct2050) {
    return { error: "Required GL accounts (2000, 2050) not found. Check chart of accounts." };
  }
  for (const d of discountsByWip) {
    if (!accounts.get(d.accountNumber)) {
      return { error: `Required GL account ${d.accountNumber} not found. Check chart of accounts.` };
    }
  }

  // Claim: pending → paid (status-gated; a concurrent double-click claims 0 rows)
  const { data: claimedVp, error: vpErr } = await supabase
    .from("vendor_payments")
    .update({
      status: "paid",
      check_number: checkNumber?.trim() || null,
      payment_date: paymentDate,
    })
    .eq("id", vendorPaymentId)
    .neq("status", "paid")
    .select("id");

  if (vpErr) return { error: vpErr.message };
  if (!claimedVp || claimedVp.length === 0) {
    return { error: "This vendor has already been paid" };
  }

  const rollbackVp = async () => {
    await supabase
      .from("vendor_payments")
      .update({ status: vp.status, check_number: null, payment_date: null })
      .eq("id", vendorPaymentId)
      .eq("status", "paid");
  };

  // Walks released invoices back to 'approved' with their prior payment_method.
  const rollbackInvoices = async (ids: string[]) => {
    for (const id of ids) {
      const prior = priorInvoices.find((p) => p.id === id);
      await supabase
        .from("invoices")
        .update({ status: "approved", payment_method: prior?.payment_method ?? null })
        .eq("id", id)
        .eq("status", "released");
    }
  };

  // Mark invoices as released (check written, not yet cleared at bank) —
  // status-gated on 'approved' and verified, so a racing release elsewhere
  // can't be double-paid.
  let releasedIds: string[] = [];
  if (invoiceIds.length > 0) {
    const { data: released, error: invErr } = await supabase
      .from("invoices")
      .update({
        status: "released",
        payment_method: "check",
      })
      .in("id", invoiceIds)
      .eq("status", "approved")
      .select("id");
    if (invErr) {
      await rollbackVp();
      return { error: invErr.message };
    }
    releasedIds = (released ?? []).map((r) => r.id);
    if (releasedIds.length !== invoiceIds.length) {
      await rollbackInvoices(releasedIds);
      await rollbackVp();
      return {
        error: `Concurrent invoice status change detected — ${releasedIds.length} of ${invoiceIds.length} invoices updated. Reload and retry.`,
      };
    }
  }

  // Primary JE: clear AP and record outstanding check at the NET cash amount.
  // With credits applied, also CR AP for each credit's standalone DR balance.
  // Net debits = (vp.amount − discount); credits split between AP (credits)
  // and 2050 (cash check).
  const apDebit = vp.amount - totalDiscount; // clears invoice AP minus discount
  const primaryLines: Array<{ account_id: string; project_id: string | null; description: string; debit: number; credit: number }> = [
    {
      account_id: acct2000,
      project_id: null,
      description: `AP cleared — ${checkRef} — ${vp.vendor_name}`,
      debit: apDebit,
      credit: 0,
    },
  ];
  if (creditsTotal > 0) {
    primaryLines.push({
      account_id: acct2000,
      project_id: null,
      description: `Vendor credits applied — ${vp.vendor_name}`,
      debit: 0,
      credit: creditsTotal,
    });
  }
  primaryLines.push({
    account_id: acct2050,
    project_id: null,
    description: `Check issued — ${checkRef} — ${vp.vendor_name}`,
    debit: 0,
    credit: netAmount,
  });

  const primaryDescParts = [`Check issued`];
  if (creditsTotal > 0) primaryDescParts.push(`credits $${creditsTotal.toFixed(2)}`);
  const primaryDesc = `${primaryDescParts.join(" w/ ")} — ${vp.vendor_name}`;

  const primary = await postJournalEntry(
    supabase,
    {
      entry_date: paymentDate,
      reference: checkRef,
      description: primaryDesc,
      status: "posted",
      source_type: "invoice_payment",
      source_id: vendorPaymentId,
      user_id: user.id,
    },
    primaryLines
  );
  if (primary.error) {
    await rollbackInvoices(releasedIds);
    await rollbackVp();
    return { error: `Check JE posting failed: ${primary.error}` };
  }

  // Voids JEs posted in this call when a later step fails. DB CHECK
  // constraint requires 'voided' (not 'void').
  const voidPostedJe = async (jeId: string | undefined) => {
    if (jeId) {
      await supabase.from("journal_entries").update({ status: "voided" }).eq("id", jeId);
    }
  };

  // Discount JE (separate, only when a discount was taken): clear the
  // residual AP (the discount we no longer owe) against WIP/CIP per project
  // so the capitalized cost reflects the discount. Keeping this as its own
  // JE with reference `DISC-VP-{id}` produces a clean audit trail.
  let discountJeId: string | undefined;
  if (totalDiscount > 0 && discountsByWip.length > 0) {
    const discountLines: Array<{
      account_id: string;
      project_id: string | null;
      description: string;
      debit: number;
      credit: number;
    }> = [
      {
        account_id: acct2000,
        project_id: null,
        description: `AP reduced for early-pay discount — ${vp.vendor_name}`,
        debit: totalDiscount,
        credit: 0,
      },
    ];
    for (const d of discountsByWip) {
      const wipAcctId = accounts.get(d.accountNumber);
      if (wipAcctId) {
        discountLines.push({
          account_id: wipAcctId,
          project_id: d.projectId,
          description: `Early-pay discount — ${vp.vendor_name}`,
          debit: 0,
          credit: d.amount,
        });
      }
    }

    const discountResult = await postJournalEntry(
      supabase,
      {
        entry_date: paymentDate,
        reference: `DISC-VP-${vendorPaymentId.slice(0, 8)}`,
        description: `Early-pay discount $${totalDiscount.toFixed(2)} — ${vp.vendor_name}`,
        status: "posted",
        source_type: "invoice_payment",
        source_id: vendorPaymentId,
        user_id: user.id,
      },
      discountLines
    );
    if (discountResult.error) {
      await voidPostedJe(primary.id);
      await rollbackInvoices(releasedIds);
      await rollbackVp();
      return { error: `Discount JE posting failed: ${discountResult.error}` };
    }
    discountJeId = discountResult.id;
  }

  // Persist credit applications (linked to one of the invoices in this
  // vendor payment — pick the first one as the anchor since credits at
  // payment time aren't tied to a specific invoice line). applied_amount
  // increments are atomic via the apply_vendor_credits RPC; any failure
  // unwinds the JEs and status claims so books and credit ledger agree.
  if (validCredits.length > 0 && invoiceIds.length > 0) {
    const anchorInvoiceId = invoiceIds[0];
    const { data: insertedApps, error: appErr } = await supabase
      .from("credit_applications")
      .insert(
        validCredits.map((c) => ({
          credit_id: c.credit_id,
          invoice_id: anchorInvoiceId,
          amount_applied: c.amount,
          applied_by: user.id,
        }))
      )
      .select("id");
    if (appErr) {
      await voidPostedJe(discountJeId);
      await voidPostedJe(primary.id);
      await rollbackInvoices(releasedIds);
      await rollbackVp();
      return { error: `Failed to record credit applications: ${appErr.message}` };
    }

    const { error: creditErr } = await supabase.rpc("apply_vendor_credits", {
      p_applications: validCredits.map((c) => ({ credit_id: c.credit_id, amount: c.amount })),
    });
    if (creditErr) {
      await supabase
        .from("credit_applications")
        .delete()
        .in("id", (insertedApps ?? []).map((r: { id: string }) => r.id));
      await voidPostedJe(discountJeId);
      await voidPostedJe(primary.id);
      await rollbackInvoices(releasedIds);
      await rollbackVp();
      return { error: `Failed to apply vendor credits: ${creditErr.message}` };
    }
  }

  // Persist per-invoice discount_taken now that all JEs are durable.
  for (const w of discountWrites) {
    await supabase
      .from("invoices")
      .update({ discount_taken: w.share })
      .eq("id", w.id);
  }

  // ---------------------------------------------------------------------------
  // Auto-create a payments register record so this check shows in the register.
  // Status "outstanding" = check cut but not yet cleared at bank.
  // ---------------------------------------------------------------------------
  // Payment Register row reflects actual cash outflow:
  //   payments.amount           = gross invoice total (vp.amount, before credits/discount)
  //   payments.discount_amount  = early-pay discount
  //   payments.credits_applied  = vendor credits applied
  // Net cash = amount − discount_amount − credits_applied — required for recon.
  const noteParts: string[] = [];
  if (totalDiscount > 0) noteParts.push(`$${totalDiscount.toFixed(2)} early-pay discount`);
  if (creditsTotal > 0) noteParts.push(`$${creditsTotal.toFixed(2)} vendor credits applied`);
  const paymentNote = noteParts.length > 0
    ? `Draw check w/ ${noteParts.join(", ")}`
    : `Draw check — ${vp.vendor_name}`;

  const { data: paymentRecord } = await supabase
    .from("payments")
    .insert({
      payment_number: checkNumber?.trim() || null,
      payment_method: "check",
      payee: vp.vendor_name,
      vendor_id: vp.vendor_id ?? null,
      amount: vp.amount,
      discount_amount: totalDiscount,
      credits_applied: creditsTotal,
      payment_date: paymentDate,
      cleared_date: null,
      status: "outstanding",
      funding_source: "bank_funded",
      draw_id: vp.draw_id,
      vendor_payment_id: vendorPaymentId,
      notes: paymentNote,
      user_id: user.id,
    })
    .select("id")
    .single();

  // Link the same invoices to the payment register record
  if (paymentRecord && invoiceIds.length > 0) {
    const paymentInvoiceLinks = invoiceIds.map((invId) => ({
      payment_id: paymentRecord.id,
      invoice_id: invId,
      amount: 0, // individual amounts are on the invoices themselves
    }));
    // Fetch actual amounts for the links
    const { data: invAmounts } = await supabase
      .from("invoices")
      .select("id, total_amount, amount")
      .in("id", invoiceIds);
    if (invAmounts) {
      for (const link of paymentInvoiceLinks) {
        const inv = invAmounts.find((i) => i.id === link.invoice_id);
        link.amount = (inv?.total_amount ?? inv?.amount ?? 0) as number;
      }
    }
    await supabase.from("payment_invoices").insert(paymentInvoiceLinks);
  }

  // If every vendor payment for this draw is now paid → auto-close the draw
  const { data: allVps } = await supabase
    .from("vendor_payments")
    .select("status")
    .eq("draw_id", vp.draw_id);

  const allPaid = (allVps ?? []).every((v) => v.status === "paid");
  if (allPaid) {
    await supabase
      .from("loan_draws")
      .update({ status: "paid" })
      .eq("id", vp.draw_id);
  }

  revalidateAfterJournalEntry({ drawId: vp.draw_id });
  return {};
}

// ---------------------------------------------------------------------------
// adjustVendorPaymentAmount
// Applies a positive or negative dollar adjustment to a pending vendor payment
// (e.g. to account for a vendor credit or disputed amount).  The resulting
// amount must be >= 0.  Cannot adjust a payment that is already paid.
// ---------------------------------------------------------------------------

export async function adjustVendorPaymentAmount(
  vendorPaymentId: string,
  adjustment: number,
  description: string
): Promise<{ error?: string; newAmount?: number }> {
  const adminCheck = await requireAdmin();
  if (!adminCheck.authorized) return { error: adminCheck.error };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  if (adjustment === 0) return { error: "Adjustment cannot be zero" };
  if (!description?.trim()) return { error: "Description is required" };

  const { data: vp } = await supabase
    .from("vendor_payments")
    .select("id, draw_id, amount, status")
    .eq("id", vendorPaymentId)
    .single();

  if (!vp) return { error: "Vendor payment not found" };
  if (vp.status === "paid") return { error: "Cannot adjust an already-paid vendor payment" };

  const newAmount = Math.round(((vp.amount ?? 0) + adjustment) * 100) / 100;
  if (newAmount < 0) {
    return { error: "Adjustment would result in a negative amount" };
  }

  // Get all invoices linked to this vendor payment to determine project_id and project_type
  const { data: links } = await supabase
    .from("vendor_payment_invoices")
    .select(`
      invoice_id,
      invoices (
        id, project_id,
        projects ( project_type )
      )
    `)
    .eq("vendor_payment_id", vendorPaymentId);

  // Determine project_id from the FIRST linked invoice — for vendor payments
  // spanning multiple projects this attribution is approximate. The nested
  // shape from PostgREST for this join isn't fully inferred by the generic
  // client types, so narrow manually with an explicit type cast.
  type JoinedInvoice = {
    id: string;
    project_id: string | null;
    projects: { project_type: string | null } | null;
  } | null;

  let projectId: string | null = null;
  let isLandDev = false;
  const firstLink = (links ?? [])[0];
  if (firstLink) {
    const firstInvoice = (firstLink as { invoices: JoinedInvoice }).invoices;
    if (firstInvoice) {
      projectId = firstInvoice.project_id ?? null;
      isLandDev = firstInvoice.projects?.project_type === "land_development";
    }
  }

  // Fetch chart of accounts — include 6900 for G&A invoices. Missing accounts
  // are a hard error BEFORE any write so we never change amounts without a JE.
  const accounts = await getAccountIdMap(supabase, ["1210", "1230", "2000", "6900"]);

  const acct1210 = accounts.get("1210");
  const acct1230 = accounts.get("1230");
  const acct2000 = accounts.get("2000");
  const acct6900 = accounts.get("6900");

  if (!acct1210 || !acct1230 || !acct2000) {
    return { error: "Required GL accounts (1210, 1230, 2000) not found. Check chart of accounts." };
  }

  // Insert the adjustment line item record
  const { data: adjRecord, error: adjErr } = await supabase
    .from("vendor_payment_adjustments")
    .insert({
      vendor_payment_id: vendorPaymentId,
      description: description.trim(),
      amount: adjustment,
    })
    .select("id")
    .single();

  if (adjErr || !adjRecord) return { error: adjErr?.message ?? "Failed to record adjustment" };

  // Keep the parent amount in sync
  const { error } = await supabase
    .from("vendor_payments")
    .update({ amount: newAmount })
    .eq("id", vendorPaymentId);

  if (error) {
    await supabase.from("vendor_payment_adjustments").delete().eq("id", adjRecord.id);
    return { error: error.message };
  }

  {
    // Determine WIP account: no project (G&A) → 6900, land dev → 1230, else → 1210
    const wipAcctId = !projectId ? (acct6900 ?? acct1210) : (isLandDev ? acct1230 : acct1210);
    const adjustmentAbsolute = Math.abs(adjustment);

    let jeLines: {
      account_id: string;
      project_id: string | null;
      description: string;
      debit: number;
      credit: number;
    }[];

    if (adjustment < 0) {
      // Negative adjustment (credit) — reduces what we owe
      // DR Accounts Payable (2000), CR WIP (1210 or 1230) or G&A (6900)
      jeLines = [
        {
          account_id: acct2000,
          project_id: projectId,
          description: `Vendor credit — ${description}`,
          debit: adjustmentAbsolute,
          credit: 0,
        },
        {
          account_id: wipAcctId,
          project_id: projectId,
          description: `Vendor credit reversal — ${description}`,
          debit: 0,
          credit: adjustmentAbsolute,
        },
      ];
    } else {
      // Positive adjustment (additional charge) — increases what we owe
      // DR WIP (1210 or 1230) or G&A (6900), CR Accounts Payable (2000)
      jeLines = [
        {
          account_id: wipAcctId,
          project_id: projectId,
          description: `Additional vendor charge — ${description}`,
          debit: adjustmentAbsolute,
          credit: 0,
        },
        {
          account_id: acct2000,
          project_id: projectId,
          description: `Additional vendor liability — ${description}`,
          debit: 0,
          credit: adjustmentAbsolute,
        },
      ];
    }

    const adjResult = await postJournalEntry(
      supabase,
      {
        entry_date: new Date().toISOString().split("T")[0],
        reference: `ADJ-VP-${vendorPaymentId.slice(0, 8)}`,
        description: `Vendor payment adjustment — ${description}`,
        status: "posted",
        source_type: "vendor_adjustment",
        source_id: adjRecord.id,
        user_id: user.id,
      },
      jeLines
    );

    if (adjResult.error) {
      // The JE didn't post — unwind the adjustment record and the amount change.
      await supabase.from("vendor_payment_adjustments").delete().eq("id", adjRecord.id);
      await supabase
        .from("vendor_payments")
        .update({ amount: vp.amount })
        .eq("id", vendorPaymentId);
      return { error: `Failed to post journal entry: ${adjResult.error}` };
    }
  }

  revalidateAfterJournalEntry({ drawId: vp.draw_id });
  return { newAmount };
}

// ---------------------------------------------------------------------------
// deleteVendorPaymentAdjustment
// Removes an adjustment line item and reverses its effect on the vendor
// payment total.  Only allowed while the vendor payment is still pending.
// ---------------------------------------------------------------------------

export async function deleteVendorPaymentAdjustment(
  adjustmentId: string
): Promise<{ error?: string }> {
  const adminCheck = await requireAdmin();
  if (!adminCheck.authorized) return { error: adminCheck.error };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  // Load the adjustment so we can reverse its amount
  const { data: adj } = await supabase
    .from("vendor_payment_adjustments")
    .select("id, vendor_payment_id, amount")
    .eq("id", adjustmentId)
    .single();

  if (!adj) return { error: "Adjustment not found" };

  // Guard: don't allow deletion once the vendor has been paid
  const { data: vp } = await supabase
    .from("vendor_payments")
    .select("id, draw_id, amount, status")
    .eq("id", adj.vendor_payment_id)
    .single();

  if (!vp) return { error: "Vendor payment not found" };
  if (vp.status === "paid") return { error: "Cannot delete an adjustment after the vendor has been paid" };

  // Delete the adjustment record
  const { error: delErr } = await supabase
    .from("vendor_payment_adjustments")
    .delete()
    .eq("id", adjustmentId);

  if (delErr) return { error: delErr.message };

  // Reverse the adjustment from the vendor payment total
  const newAmount = Math.round(((vp.amount ?? 0) - adj.amount) * 100) / 100;
  const { error: updErr } = await supabase
    .from("vendor_payments")
    .update({ amount: newAmount })
    .eq("id", adj.vendor_payment_id);

  if (updErr) return { error: updErr.message };

  // Void any journal entry that was posted for this adjustment
  const { data: relatedJEs } = await supabase
    .from("journal_entries")
    .select("id")
    .eq("source_id", adjustmentId)
    .eq("status", "posted");

  if (relatedJEs && relatedJEs.length > 0) {
    const jeIds = relatedJEs.map((je) => je.id);
    // DB CHECK constraint requires 'voided' (not 'void').
    const { error: voidErr } = await supabase
      .from("journal_entries")
      .update({ status: "voided" })
      .in("id", jeIds);
    if (voidErr) return { error: `Failed to void related JEs: ${voidErr.message}` };
  }

  revalidateAfterJournalEntry({ drawId: vp.draw_id });
  return {};
}
