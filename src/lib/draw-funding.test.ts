import { describe, expect, it } from "vitest";
import { buildFundingPlan, type FundingPlanInput } from "./draw-funding";

const ACCOUNTS = {
  cash: "acct-1000",
  dueFromLender: "acct-1120",
  constructionWip: "acct-1210",
  cipLand: "acct-1230",
  accountsPayable: "acct-2000",
  drawsPendingFunding: "acct-2060",
  gaExpense: "acct-6900",
  fallbackLoanPayable: "acct-2100",
};

const HOUSES = ["h1", "h2", "h3", "h4", "h5", "h6"];
const LOANS = HOUSES.map((h, i) => ({ id: `loan-${h}`, project_id: h, coa_account_id: `acct-220${i + 1}` }));

function input(over: Partial<FundingPlanInput>): FundingPlanInput {
  return {
    draw: { id: "e89d5338-e7dd-4450-936c-7d89741f145d", total_amount: 0 },
    displayName: "Draw Request – Week 37 2026",
    lenderName: "First Bank",
    entryDate: "2026-09-10",
    userId: "user-1",
    accounts: ACCOUNTS,
    invoices: [],
    lineItems: [],
    loans: LOANS,
    ...over,
  };
}

const inv = (id: string, amount: number, project_id: string | null, extra: object = {}) => ({
  id,
  amount,
  vendor: `Vendor ${id}`,
  vendor_id: `vendor-${id}`,
  invoice_number: `INV-${id}`,
  project_id,
  project_type: project_id ? "home_construction" : null,
  wip_ap_posted: true,
  status: "approved",
  ...extra,
});

const sum = (xs: number[]) => Math.round(xs.reduce((s, x) => s + x, 0) * 100) / 100;
const balanced = (lines: { debit: number; credit: number }[]) =>
  Math.abs(sum(lines.map((l) => l.debit)) - sum(lines.map((l) => l.credit))) < 0.005;

describe("buildFundingPlan", () => {
  // Draw #12 (2026-09-10): one $5,307 invoice split across all six homes.
  const splits = [907, 862, 907, 862, 862, 907];
  const multiProject = input({
    draw: { id: "e89d5338-e7dd-4450-936c-7d89741f145d", total_amount: 5307 },
    invoices: [inv("a", 5307, "h1")],
    lineItems: HOUSES.map((h, i) => ({
      invoice_id: "a",
      project_id: h,
      project_type: "home_construction",
      amount: splits[i]!,
    })),
  });

  it("splits a multi-project invoice across each home's loan payable account", () => {
    const { plan, error } = buildFundingPlan(multiProject);
    expect(error).toBeUndefined();
    const loanJe = plan!.journalEntries.find((je) => je.header.reference === "DRAW-LOAN-e89d5338")!;
    expect(loanJe.lines[0]).toMatchObject({ account_id: "acct-2060", debit: 5307, credit: 0 });
    const credits = Object.fromEntries(loanJe.lines.slice(1).map((l) => [l.account_id, l.credit]));
    expect(credits).toEqual({
      "acct-2201": 907,
      "acct-2202": 862,
      "acct-2203": 907,
      "acct-2204": 862,
      "acct-2205": 862,
      "acct-2206": 907,
    });
    expect(plan!.loanIncrements).toEqual(HOUSES.map((h, i) => ({ loan_id: `loan-${h}`, amount: splits[i] })));
  });

  it("posts cash received against Due from Lender for the draw total", () => {
    const { plan } = buildFundingPlan(multiProject);
    const cashJe = plan!.journalEntries[0]!;
    expect(cashJe.header).toMatchObject({
      reference: "DRAW-FUND-e89d5338",
      source_type: "loan_draw",
      source_id: "e89d5338-e7dd-4450-936c-7d89741f145d",
      status: "posted",
      entry_date: "2026-09-10",
    });
    expect(cashJe.lines).toEqual([
      expect.objectContaining({ account_id: "acct-1000", debit: 5307, credit: 0, project_id: null }),
      expect.objectContaining({ account_id: "acct-1120", debit: 0, credit: 5307, project_id: null }),
    ]);
  });

  it("produces only balanced journal entries", () => {
    const { plan } = buildFundingPlan(multiProject);
    for (const je of plan!.journalEntries) expect(balanced(je.lines)).toBe(true);
  });

  it("skips WIP/AP for invoices already posted at approval", () => {
    const { plan } = buildFundingPlan(multiProject);
    expect(plan!.journalEntries.map((je) => je.header.reference)).toEqual([
      "DRAW-FUND-e89d5338",
      "DRAW-LOAN-e89d5338",
    ]);
    expect(plan!.wipPostedInvoiceIds).toEqual([]);
  });

  it("posts WIP/AP by project type for invoices not yet posted", () => {
    const { plan } = buildFundingPlan(
      input({
        draw: { id: "aaaaaaaa-0000", total_amount: 600 },
        invoices: [
          inv("home", 100, "h1", { wip_ap_posted: false }),
          inv("split", 500, "h1", { wip_ap_posted: false }),
          inv("posted", 0, "h2", { wip_ap_posted: false }), // zero amount → ignored
        ],
        lineItems: [
          { invoice_id: "split", project_id: "h2", project_type: "home_construction", amount: 200 },
          { invoice_id: "split", project_id: "land", project_type: "land_development", amount: 250 },
          { invoice_id: "split", project_id: null, project_type: null, amount: 50 },
        ],
        loans: [...LOANS, { id: "loan-land", project_id: "land", coa_account_id: "acct-2207" }],
      })
    );
    const wip = plan!.journalEntries.find((je) => je.header.reference === "DRAW-WIP-aaaaaaaa")!;
    expect(wip.lines.map((l) => [l.account_id, l.project_id, l.debit, l.credit])).toEqual([
      ["acct-1210", "h1", 100, 0],
      ["acct-1210", "h2", 200, 0],
      ["acct-1230", "land", 250, 0],
      ["acct-6900", null, 50, 0],
      ["acct-2000", null, 0, 600],
    ]);
    expect(wip.lines[0]!.description).toBe("Vendor home — Inv #INV-home");
    expect(plan!.wipPostedInvoiceIds).toEqual(["home", "split"]);
  });

  it("sends amounts without a loan-specific account to the fallback payable", () => {
    const { plan } = buildFundingPlan(
      input({
        draw: { id: "bbbbbbbb-0000", total_amount: 300 },
        invoices: [inv("a", 100, "h1"), inv("b", 150, "no-loan-project"), inv("c", 50, null)],
      })
    );
    const loanJe = plan!.journalEntries.find((je) => je.header.reference === "DRAW-LOAN-bbbbbbbb")!;
    const credits = Object.fromEntries(loanJe.lines.slice(1).map((l) => [l.account_id, l.credit]));
    expect(credits).toEqual({ "acct-2201": 100, "acct-2100": 200 });
    expect(plan!.loanIncrements).toEqual([{ loan_id: "loan-h1", amount: 100 }]);
  });

  it("refuses to plan when the draw total does not match its invoices", () => {
    const { plan, error } = buildFundingPlan(
      input({ draw: { id: "cccccccc-0000", total_amount: 999 }, invoices: [inv("a", 100, "h1")] })
    );
    expect(plan).toBeUndefined();
    expect(error).toMatch(/would not balance/);
  });

  it("does not bump a balance when a project has two active loans from the lender", () => {
    const { plan } = buildFundingPlan(
      input({
        draw: { id: "dddddddd-0000", total_amount: 100 },
        invoices: [inv("a", 100, "h1")],
        loans: [...LOANS, { id: "loan-h1-second", project_id: "h1", coa_account_id: "acct-2299" }],
      })
    );
    expect(plan!.loanIncrements).toEqual([]);
  });

  it("creates one pending payment per vendor and locks every invoice", () => {
    const { plan } = buildFundingPlan(
      input({
        draw: { id: "eeeeeeee-0000", total_amount: 963.28 },
        invoices: [
          inv("a", 300, "h1", { vendor_id: "v1", vendor: "Acme" }),
          inv("b", 200.28, "h2", { vendor_id: "v1", vendor: "Acme" }),
          inv("c", 400, "h3", { vendor_id: null, vendor: "Cash Vendor" }),
          inv("d", 63, "h4", { vendor_id: "v2", vendor: "Paid Already", status: "cleared" }),
        ],
      })
    );
    expect(plan!.vendorPayments).toEqual([
      { vendor_id: "v1", vendor_name: "Acme", amount: 500.28, invoice_ids: ["a", "b"] },
      { vendor_id: null, vendor_name: "Cash Vendor", amount: 400, invoice_ids: ["c"] },
    ]);
    expect(plan!.lockInvoiceIds).toEqual(["a", "b", "c", "d"]);
    expect(plan!.finalStatus).toBe("funded");
  });

  it("closes a pure reimbursement draw straight to paid", () => {
    const { plan } = buildFundingPlan(
      input({
        draw: { id: "ffffffff-0000", total_amount: 100 },
        invoices: [inv("a", 100, "h1", { status: "cleared" })],
      })
    );
    expect(plan!.vendorPayments).toEqual([]);
    expect(plan!.finalStatus).toBe("paid");
  });
});
