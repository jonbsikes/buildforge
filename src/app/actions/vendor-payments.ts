"use server";

import { createClient } from "@/lib/supabase/server";
import { requireAdmin } from "@/lib/auth";
import { revalidateAfterJournalEntry } from "@/lib/cache";
import { getAccountIdMap } from "@/lib/gl/accounts";
import { postJournalEntry } from "@/lib/gl/postEntry";

// Vendor payments on a funded draw: recording checks, adjusting amounts and
// reversing adjustments. Draw assembly, submission and funding live in draws.ts.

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
