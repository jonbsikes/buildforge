/**
 * Which pending-draw invoices belong on a draw for a given lender.
 *
 * Kept free of database calls so the rule is unit-tested: an invoice qualifies
 * when it is not already riding another draw AND either its header project or
 * any of its line items belongs to one of the lender's projects (multi-project
 * invoices can have a dominant project that differs from their line items).
 */

export interface DrawCandidateInvoice {
  id: string;
  amount: number | null;
  project_id: string | null;
}

export interface DrawCandidateLineItem {
  invoice_id: string;
  project_id: string | null;
}

export function selectInvoicesForLender<T extends DrawCandidateInvoice>(
  candidates: readonly T[],
  lineItems: readonly DrawCandidateLineItem[],
  lenderProjectIds: ReadonlySet<string>,
  lockedInvoiceIds: ReadonlySet<string>
): T[] {
  const lineItemMatch = new Set<string>();
  for (const li of lineItems) {
    if (li.project_id && lenderProjectIds.has(li.project_id)) lineItemMatch.add(li.invoice_id);
  }

  return candidates.filter(
    (inv) =>
      !lockedInvoiceIds.has(inv.id) &&
      ((inv.project_id != null && lenderProjectIds.has(inv.project_id)) || lineItemMatch.has(inv.id))
  );
}

/** Sum of invoice amounts, treating a missing amount as zero. */
export function drawTotal(invoices: readonly DrawCandidateInvoice[]): number {
  return invoices.reduce((sum, inv) => sum + (inv.amount ?? 0), 0);
}
