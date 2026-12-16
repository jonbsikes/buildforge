/**
 * Everything that has to happen when a draw is funded, computed up front.
 *
 * `buildFundingPlan` is pure: it turns the draw, its invoices, their line
 * items and the lender's loans into a list of journal entries and side
 * effects. `fundDraw` then hands the whole plan to the `fund_draw_apply`
 * Postgres function, which applies it in ONE transaction — either every
 * journal entry, loan balance, invoice flag and vendor payment lands, or
 * nothing does.
 *
 * Journal entries (see CLAUDE.md → Automated Journal Entry Triggers):
 *   DRAW-FUND  DR Cash 1000 / CR Due from Lender 1120
 *   DRAW-LOAN  DR Draws Pending Funding 2060 / CR per-loan Loan Payable 220x
 *   DRAW-WIP   DR WIP 1210 / CIP 1230 / G&A 6900 / CR Accounts Payable 2000
 *              — only for invoices whose WIP/AP was not posted at approval
 */

import type { JournalEntryHeaderInput, JournalEntryLineInput } from "@/lib/gl/postEntry";

export interface FundingAccounts {
  cash: string; // 1000
  dueFromLender: string; // 1120
  constructionWip: string; // 1210
  cipLand: string; // 1230
  accountsPayable: string; // 2000
  drawsPendingFunding: string; // 2060
  /** 6900 — debit account for line items with no project. Falls back to 1210. */
  gaExpense?: string | null;
  /** 2100 — credited when a project has no loan-specific payable account. */
  fallbackLoanPayable?: string | null;
}

export interface FundingInvoice {
  id: string;
  amount: number | null;
  vendor: string | null;
  vendor_id: string | null;
  invoice_number: string | null;
  project_id: string | null;
  project_type: string | null;
  wip_ap_posted: boolean | null;
  status: string | null;
}

export interface FundingLineItem {
  invoice_id: string;
  project_id: string | null;
  project_type: string | null;
  amount: number | null;
}

/** An active loan from the draw's lender. */
export interface FundingLoan {
  id: string;
  project_id: string | null;
  coa_account_id: string | null;
}

export interface FundingPlanInput {
  draw: { id: string; total_amount: number };
  displayName: string;
  lenderName: string;
  /** Entry date for every JE (YYYY-MM-DD). */
  entryDate: string;
  userId: string;
  accounts: FundingAccounts;
  invoices: FundingInvoice[];
  lineItems: FundingLineItem[];
  loans: FundingLoan[];
}

export interface PlannedJournalEntry {
  header: JournalEntryHeaderInput;
  lines: JournalEntryLineInput[];
}

// A type alias (not an interface) so it is assignable to the RPC's Json argument.
export type PlannedVendorPayment = {
  vendor_id: string | null;
  vendor_name: string;
  amount: number;
  invoice_ids: string[];
};

export interface FundingPlan {
  journalEntries: PlannedJournalEntry[];
  /** Amount to add to each loan's current_balance. */
  loanIncrements: { loan_id: string; amount: number }[];
  /** Invoices that get wip_ap_posted = true (their WIP/AP JE is in this plan). */
  wipPostedInvoiceIds: string[];
  /** Invoices that get pending_draw = false (locked against re-draw). */
  lockInvoiceIds: string[];
  /** One pending vendor payment per vendor still owed a check. */
  vendorPayments: PlannedVendorPayment[];
  /** 'paid' when nothing is owed to vendors (pure reimbursement draw). */
  finalStatus: "funded" | "paid";
}

/** Reference prefix shared by the retry guard and the plan. */
export function drawFundReference(drawId: string): string {
  return `DRAW-FUND-${drawId.slice(0, 8)}`;
}

function entriesBalance(lines: JournalEntryLineInput[]): boolean {
  const debits = lines.reduce((s, l) => s + (l.debit || 0), 0);
  const credits = lines.reduce((s, l) => s + (l.credit || 0), 0);
  return Math.abs(debits - credits) < 0.005;
}

export function buildFundingPlan(input: FundingPlanInput): { plan?: FundingPlan; error?: string } {
  const { draw, displayName, lenderName, entryDate, userId, accounts, invoices, loans } = input;
  const shortId = draw.id.slice(0, 8);
  const header = (reference: string, description: string): JournalEntryHeaderInput => ({
    entry_date: entryDate,
    reference,
    description,
    status: "posted",
    source_type: "loan_draw",
    source_id: draw.id,
    user_id: userId,
  });

  const lineItemsByInvoice = new Map<string, FundingLineItem[]>();
  for (const li of input.lineItems) {
    const list = lineItemsByInvoice.get(li.invoice_id) ?? [];
    list.push(li);
    lineItemsByInvoice.set(li.invoice_id, list);
  }

  // ── Per-project funded amounts ────────────────────────────────────────────
  // From line items where an invoice has them (multi-project invoices split
  // across loans), otherwise from the invoice's header project.
  const projectAmounts = new Map<string, number>();
  let untiedAmount = 0; // no project on the header or the line item
  for (const inv of invoices) {
    if (!inv.amount) continue;
    const lineItems = lineItemsByInvoice.get(inv.id) ?? [];
    if (lineItems.length > 0) {
      for (const li of lineItems) {
        const amt = li.amount ?? 0;
        if (amt === 0) continue;
        const pid = li.project_id ?? inv.project_id ?? null;
        if (pid) projectAmounts.set(pid, (projectAmounts.get(pid) ?? 0) + amt);
        else untiedAmount += amt;
      }
    } else if (inv.project_id) {
      projectAmounts.set(inv.project_id, (projectAmounts.get(inv.project_id) ?? 0) + inv.amount);
    } else {
      untiedAmount += inv.amount;
    }
  }

  const journalEntries: PlannedJournalEntry[] = [];

  // ── (a) Cash received: DR 1000 / CR 1120 ─────────────────────────────────
  journalEntries.push({
    header: header(drawFundReference(draw.id), `Draw funded — ${displayName} — ${lenderName}`),
    lines: [
      {
        account_id: accounts.cash,
        project_id: null,
        description: `Cash received — ${displayName} — ${lenderName}`,
        debit: draw.total_amount,
        credit: 0,
      },
      {
        account_id: accounts.dueFromLender,
        project_id: null,
        description: `Clear Due from Lender — ${displayName} — ${lenderName}`,
        debit: 0,
        credit: draw.total_amount,
      },
    ],
  });

  // ── (b) Loan balance recognised: DR 2060 / CR per-loan Loan Payable ──────
  const loansByProject = new Map<string, FundingLoan[]>();
  for (const loan of loans) {
    if (!loan.project_id) continue;
    const list = loansByProject.get(loan.project_id) ?? [];
    list.push(loan);
    loansByProject.set(loan.project_id, list);
  }

  if (invoices.length > 0) {
    const coaAmounts = new Map<string, number>();
    let unmapped = untiedAmount;
    for (const [projectId, amt] of projectAmounts) {
      const coaId = (loansByProject.get(projectId) ?? [])
        .map((l) => l.coa_account_id)
        .filter((id): id is string => !!id)
        .pop();
      if (coaId) coaAmounts.set(coaId, (coaAmounts.get(coaId) ?? 0) + amt);
      else unmapped += amt;
    }
    if (unmapped > 0 && accounts.fallbackLoanPayable) {
      coaAmounts.set(
        accounts.fallbackLoanPayable,
        (coaAmounts.get(accounts.fallbackLoanPayable) ?? 0) + unmapped
      );
    }

    if (coaAmounts.size > 0) {
      const lines: JournalEntryLineInput[] = [
        {
          account_id: accounts.drawsPendingFunding,
          project_id: null,
          description: `Clear Draws Pending Funding — ${displayName} — ${lenderName}`,
          debit: draw.total_amount,
          credit: 0,
        },
      ];
      for (const [coaId, creditAmount] of coaAmounts) {
        lines.push({
          account_id: coaId,
          project_id: null,
          description: `Loan Payable — ${displayName} — ${lenderName}`,
          debit: 0,
          credit: creditAmount,
        });
      }
      if (!entriesBalance(lines)) {
        const credits = lines.reduce((s, l) => s + l.credit, 0);
        return {
          error:
            `Loan JE would not balance: draw total ${draw.total_amount.toFixed(2)} vs ` +
            `invoice amounts allocated to loans ${credits.toFixed(2)}. ` +
            `Check that the draw total matches its invoices and that every project has a loan payable account.`,
        };
      }
      journalEntries.push({
        header: header(`DRAW-LOAN-${shortId}`, `Loan balance recognized — ${displayName} — ${lenderName}`),
        lines,
      });
    }
  }

  // ── (c) WIP/AP for invoices not posted at approval ───────────────────────
  const debitAccountFor = (projectId: string | null, projectType: string | null) =>
    !projectId
      ? accounts.gaExpense ?? accounts.constructionWip
      : projectType === "land_development"
        ? accounts.cipLand
        : accounts.constructionWip;

  const wipLines: JournalEntryLineInput[] = [];
  const wipPostedInvoiceIds: string[] = [];
  for (const inv of invoices) {
    if (!inv.amount || inv.wip_ap_posted) continue;
    wipPostedInvoiceIds.push(inv.id);
    const label = [inv.vendor, inv.invoice_number].filter(Boolean).join(" — Inv #");
    const items = lineItemsByInvoice.get(inv.id) ?? [];
    if (items.length > 0) {
      for (const li of items) {
        if (!li.amount || li.amount <= 0) continue;
        wipLines.push({
          account_id: debitAccountFor(li.project_id, li.project_type),
          project_id: li.project_id ?? null,
          description: label,
          debit: li.amount,
          credit: 0,
        });
      }
    } else {
      wipLines.push({
        account_id: debitAccountFor(inv.project_id, inv.project_type),
        project_id: inv.project_id ?? null,
        description: label,
        debit: inv.amount,
        credit: 0,
      });
    }
  }

  const totalWip = wipLines.reduce((s, l) => s + l.debit, 0);
  const wipEntryPosted = wipLines.length > 0 && totalWip > 0;
  if (wipEntryPosted) {
    journalEntries.push({
      header: header(`DRAW-WIP-${shortId}`, `Construction costs — ${displayName} — ${lenderName}`),
      lines: [
        ...wipLines,
        {
          account_id: accounts.accountsPayable,
          project_id: null,
          description: `Accounts Payable — ${displayName} — ${lenderName}`,
          debit: 0,
          credit: totalWip,
        },
      ],
    });
  }

  // ── Loan balances ─────────────────────────────────────────────────────────
  // A project's funded amount is added to its loan only when the lender has
  // exactly one active loan on that project; an ambiguous match is skipped.
  const loanIncrements: { loan_id: string; amount: number }[] = [];
  for (const [projectId, amount] of projectAmounts) {
    const projectLoans = loansByProject.get(projectId) ?? [];
    if (projectLoans.length === 1) loanIncrements.push({ loan_id: projectLoans[0]!.id, amount });
  }

  // ── Vendor payments: one pending check per vendor still owed ─────────────
  // Invoices already paid out of pocket (released/cleared) are reimbursements
  // to the builder — no vendor check is owed.
  const vendorGroups = new Map<string, PlannedVendorPayment>();
  for (const inv of invoices) {
    if (inv.status === "released" || inv.status === "cleared") continue;
    const key = inv.vendor_id ?? `name:${inv.vendor ?? "Unknown"}`;
    let group = vendorGroups.get(key);
    if (!group) {
      group = {
        vendor_id: inv.vendor_id ?? null,
        vendor_name: inv.vendor ?? "Unknown Vendor",
        amount: 0,
        invoice_ids: [],
      };
      vendorGroups.set(key, group);
    }
    group.amount += inv.amount ?? 0;
    group.invoice_ids.push(inv.id);
  }
  const vendorPayments = [...vendorGroups.values()];

  return {
    plan: {
      journalEntries,
      loanIncrements,
      wipPostedInvoiceIds: wipEntryPosted ? wipPostedInvoiceIds : [],
      lockInvoiceIds: invoices.map((inv) => inv.id),
      vendorPayments,
      finalStatus: vendorPayments.length === 0 ? "paid" : "funded",
    },
  };
}
