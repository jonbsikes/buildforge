import { describe, expect, it } from "vitest";
import { drawTotal, selectInvoicesForLender } from "./draw-eligibility";

const LENDER_PROJECTS = new Set(["house-1", "house-2"]);
const NONE = new Set<string>();

describe("selectInvoicesForLender", () => {
  it("includes an invoice whose header project belongs to the lender", () => {
    const inv = [{ id: "a", amount: 100, project_id: "house-1" }];
    expect(selectInvoicesForLender(inv, [], LENDER_PROJECTS, NONE)).toEqual(inv);
  });

  it("includes a multi-project invoice matched only through a line item", () => {
    const inv = [{ id: "a", amount: 300, project_id: "other-lender-house" }];
    const lines = [
      { invoice_id: "a", project_id: "other-lender-house" },
      { invoice_id: "a", project_id: "house-2" },
    ];
    expect(selectInvoicesForLender(inv, lines, LENDER_PROJECTS, NONE)).toEqual(inv);
  });

  it("excludes invoices for another lender's projects and G&A invoices", () => {
    const inv = [
      { id: "a", amount: 100, project_id: "other-lender-house" },
      { id: "b", amount: 50, project_id: null },
    ];
    const lines = [{ invoice_id: "b", project_id: null }];
    expect(selectInvoicesForLender(inv, lines, LENDER_PROJECTS, NONE)).toEqual([]);
  });

  it("excludes an invoice already riding another draw", () => {
    const inv = [
      { id: "a", amount: 100, project_id: "house-1" },
      { id: "b", amount: 200, project_id: "house-1" },
    ];
    const result = selectInvoicesForLender(inv, [], LENDER_PROJECTS, new Set(["a"]));
    expect(result.map((r) => r.id)).toEqual(["b"]);
  });

  it("ignores line items that belong to non-candidate invoices", () => {
    const inv = [{ id: "a", amount: 100, project_id: "other-lender-house" }];
    const lines = [{ invoice_id: "zzz", project_id: "house-1" }];
    expect(selectInvoicesForLender(inv, lines, LENDER_PROJECTS, NONE)).toEqual([]);
  });
});

describe("drawTotal", () => {
  it("sums amounts and treats a missing amount as zero", () => {
    expect(
      drawTotal([
        { id: "a", amount: 963.28, project_id: null },
        { id: "b", amount: null, project_id: null },
        { id: "c", amount: 588.27, project_id: null },
      ])
    ).toBeCloseTo(1551.55, 2);
  });
});
