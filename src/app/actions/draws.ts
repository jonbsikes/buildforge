"use server";

import { createClient } from "@/lib/supabase/server";
import { drawDisplayName } from "@/lib/draws";
import { requireAdmin } from "@/lib/auth";
import { revalidateAfterDrawAssembly, revalidateAfterJournalEntry } from "@/lib/cache";
import { getAccountIdMap } from "@/lib/gl/accounts";
import { postJournalEntry } from "@/lib/gl/postEntry";
import { chunk, fetchInChunks } from "@/lib/supabase/batch";
import {
  buildFundingPlan,
  drawFundReference,
  type FundingInvoice,
  type FundingLineItem,
  type FundingLoan,
} from "@/lib/draw-funding";
import { drawTotal, selectInvoicesForLender } from "@/lib/draw-eligibility";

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
  for (const ids of chunk(candidateIds)) {
    const { data, error } = await supabase
      .from("draw_invoices")
      .select("draw_id, invoice_id")
      .in("invoice_id", ids);
    if (error) return { error: error.message, locked };
    links.push(...(data ?? []));
  }
  if (links.length === 0) return { locked };

  const lockingDrawIds = new Set<string>();
  for (const ids of chunk([...new Set(links.map((l) => l.draw_id))])) {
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
    for (const ids of chunk(invoiceIds)) {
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

  const candidateLineItems: { invoice_id: string; project_id: string | null }[] = [];
  for (const ids of chunk(candidateIds)) {
    const { data: liRows, error: liErr } = await supabase
      .from("invoice_line_items")
      .select("invoice_id, project_id")
      .in("invoice_id", ids);
    if (liErr) return { error: liErr.message };
    candidateLineItems.push(...(liRows ?? []));
  }

  const invRows = selectInvoicesForLender(
    candidates ?? [],
    candidateLineItems,
    lenderProjectIds,
    lockCheck.locked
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
  const total = drawTotal(qualifiedRows);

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
          ? "This draw is stuck in a half-funded state from an older version — review the GL before retrying"
          : "Only submitted draws can be marked as funded",
    };
  }

  // Atomicity model: read everything, compute the full funding plan in code
  // (buildFundingPlan — pure and unit-tested), then apply it with ONE database
  // call. fund_draw_apply runs in a single transaction and locks the draw row,
  // so either every journal entry, loan balance, invoice flag and vendor
  // payment lands or nothing does, and two concurrent calls cannot both fund.
  const lender = draw.contacts as { name: string } | null;
  const lenderName = lender?.name ?? "Unknown Lender";
  const displayName = drawDisplayName(draw.draw_date);
  const today = new Date().toISOString().split("T")[0]!;

  const [accounts, { data: priorFund }, { data: drawInvoiceDetails, error: invErr }] = await Promise.all([
    getAccountIdMap(supabase, ["1000", "1120", "1210", "1230", "2000", "2060", "2100", "6900"]),
    // Retry guard (also enforced inside fund_draw_apply): never double-post.
    supabase
      .from("journal_entries")
      .select("id")
      .eq("reference", drawFundReference(drawId))
      .eq("status", "posted")
      .limit(1),
    supabase
      .from("draw_invoices")
      .select(`
        invoice_id,
        invoices (
          id, amount, vendor, vendor_id, invoice_number, project_id, wip_ap_posted, status,
          projects ( project_type )
        )
      `)
      .eq("draw_id", drawId),
  ]);

  const acct1000 = accounts.get("1000");
  const acct1120 = accounts.get("1120");
  const acct1210 = accounts.get("1210");
  const acct1230 = accounts.get("1230");
  const acct2000 = accounts.get("2000");
  const acct2060 = accounts.get("2060");

  // Missing GL accounts are a hard error — never silently skip a funding JE.
  if (!acct1000 || !acct1120 || !acct1210 || !acct1230 || !acct2000 || !acct2060) {
    return { error: "Required GL accounts (1000, 1120, 1210, 1230, 2000, 2060) not found. Check chart of accounts." };
  }
  if (priorFund && priorFund.length > 0) {
    return { error: "A funding journal entry already exists for this draw — review the GL before retrying." };
  }
  if (invErr) return { error: invErr.message };

  type InvDetail = {
    id: string;
    amount: number | null;
    vendor: string | null;
    vendor_id: string | null;
    invoice_number: string | null;
    project_id: string | null;
    wip_ap_posted: boolean | null;
    status: string | null;
    projects: { project_type: string } | null;
  };
  const invoices: FundingInvoice[] = [];
  for (const di of drawInvoiceDetails ?? []) {
    const inv = di.invoices as InvDetail | null;
    if (!inv) continue;
    invoices.push({
      id: inv.id,
      amount: inv.amount,
      vendor: inv.vendor,
      vendor_id: inv.vendor_id,
      invoice_number: inv.invoice_number,
      project_id: inv.project_id,
      project_type: inv.projects?.project_type ?? null,
      wip_ap_posted: inv.wip_ap_posted,
      status: inv.status,
    });
  }

  // Line items split each invoice across projects (and thus loans / WIP accounts).
  const { data: liRows, error: liErr } = await fetchInChunks(
    invoices.map((inv) => inv.id),
    (ids) =>
      supabase
        .from("invoice_line_items")
        .select("invoice_id, amount, project_id, projects ( project_type )")
        .in("invoice_id", ids)
  );
  if (liErr) return { error: liErr.message };
  const lineItems: FundingLineItem[] = liRows.map((li) => ({
    invoice_id: li.invoice_id,
    project_id: li.project_id,
    project_type: (li.projects as { project_type: string } | null)?.project_type ?? null,
    amount: li.amount,
  }));

  // Active loans from this lender on every project the draw touches.
  const projectIds = [
    ...new Set(
      [...invoices.map((inv) => inv.project_id), ...lineItems.map((li) => li.project_id)].filter(
        (id): id is string => !!id
      )
    ),
  ];
  let loans: FundingLoan[] = [];
  if (draw.lender_id && projectIds.length > 0) {
    const { data: loanRows, error: loanErr } = await supabase
      .from("loans")
      .select("id, project_id, coa_account_id")
      .eq("lender_id", draw.lender_id)
      .in("project_id", projectIds)
      .eq("status", "active");
    if (loanErr) return { error: loanErr.message };
    loans = loanRows ?? [];
  }

  const { plan, error: planErr } = buildFundingPlan({
    draw: { id: draw.id, total_amount: draw.total_amount },
    displayName,
    lenderName,
    entryDate: today,
    userId: user.id,
    accounts: {
      cash: acct1000,
      dueFromLender: acct1120,
      constructionWip: acct1210,
      cipLand: acct1230,
      accountsPayable: acct2000,
      drawsPendingFunding: acct2060,
      gaExpense: accounts.get("6900") ?? null,
      fallbackLoanPayable: accounts.get("2100") ?? null,
    },
    invoices,
    lineItems,
    loans,
  });
  if (planErr || !plan) return { error: planErr ?? "Could not build the funding plan" };

  const { error: applyErr } = await supabase.rpc("fund_draw_apply", {
    p_draw_id: drawId,
    p_fund_reference: drawFundReference(drawId),
    p_journal_entries: plan.journalEntries.map((je) => ({
      ...je.header,
      lines: je.lines.map((l) => ({
        account_id: l.account_id,
        project_id: l.project_id ?? null,
        cost_code_id: l.cost_code_id ?? null,
        loan_id: l.loan_id ?? null,
        description: l.description ?? null,
        debit: l.debit || 0,
        credit: l.credit || 0,
      })),
    })),
    p_loan_increments: plan.loanIncrements,
    p_wip_posted_invoice_ids: plan.wipPostedInvoiceIds,
    p_lock_invoice_ids: plan.lockInvoiceIds,
    p_vendor_payments: plan.vendorPayments,
    p_final_status: plan.finalStatus,
  });
  if (applyErr) return { error: `Funding failed — nothing was posted: ${applyErr.message}` };

  revalidateAfterJournalEntry({ drawId });
  return {};
}
