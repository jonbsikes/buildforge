"use server";

import { createClient } from "@/lib/supabase/server";
import { requireAdmin } from "@/lib/auth";
import { postJournalEntry } from "@/lib/gl/postEntry";
import { revalidateAfterJournalEntry } from "@/lib/cache";

export interface TransferLotInput {
  /** Destination home construction project (receives the lot cost in WIP). */
  homeProjectId: string;
  /** Source land development project (Prairie Sky — CIP is credited). */
  sourceProjectId: string;
  /** Lot number as it reads on the plat, e.g. "14". */
  lotNumber: string;
  /** Per-lot allocation. Must exclude refundable items (e.g. utility deposits). */
  amount: number;
  /** JE entry date (YYYY-MM-DD). Defaults to today. */
  entryDate?: string;
}

/**
 * Post the conventional lot-transfer JE (CLAUDE.md "Manual JE conventions"):
 *   DR 1210 Construction WIP   — home project, cost code 34 "Lot"
 *   CR 1230 CIP — Land Improvements — land dev project, cost code 126 "Lot Sale Allocation"
 * Reference: LOT-XFER-<house number>, line description "Lot N → <full address>".
 */
export async function transferLot(input: TransferLotInput) {
  const adminCheck = await requireAdmin();
  if (!adminCheck.authorized) return { error: adminCheck.error ?? "Permission denied" };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  const lotNumber = input.lotNumber.trim();
  if (!lotNumber) return { error: "Lot number is required" };
  const amount = Math.round(input.amount * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) return { error: "Amount must be greater than zero" };

  const [homeResult, sourceResult, accountsResult, costCodesResult] = await Promise.all([
    supabase
      .from("projects")
      .select("id, name, address, project_type")
      .eq("id", input.homeProjectId)
      .single(),
    supabase
      .from("projects")
      .select("id, name, address, project_type")
      .eq("id", input.sourceProjectId)
      .single(),
    supabase
      .from("chart_of_accounts")
      .select("id, account_number")
      .in("account_number", ["1210", "1230"]),
    supabase
      .from("cost_codes")
      .select("id, code")
      .in("code", ["34", "126"]),
  ]);

  const home = homeResult.data;
  const source = sourceResult.data;
  if (!home) return { error: "Home project not found" };
  if (!source) return { error: "Source land development project not found" };
  if (home.project_type !== "home_construction") {
    return { error: "Destination must be a home construction project" };
  }
  if (source.project_type !== "land_development") {
    return { error: "Source must be a land development project" };
  }

  const wipAccount = (accountsResult.data ?? []).find((a) => a.account_number === "1210");
  const cipAccount = (accountsResult.data ?? []).find((a) => a.account_number === "1230");
  if (!wipAccount || !cipAccount) {
    return { error: "Chart of accounts is missing 1210 (Construction WIP) or 1230 (CIP — Land Improvements)" };
  }

  const lotCode = (costCodesResult.data ?? []).find((c) => c.code === "34");
  const allocationCode = (costCodesResult.data ?? []).find((c) => c.code === "126");
  if (!lotCode || !allocationCode) {
    return { error: "Cost codes 34 (Lot) or 126 (Lot Sale Allocation) not found in the master list" };
  }

  const address = (home.address ?? "").trim();
  if (!address) return { error: "The home project has no address — set it first (the JE reference and description use it)" };

  // Reference convention: LOT-XFER-<house number> (e.g. LOT-XFER-7081),
  // falling back to the full address when it doesn't start with a number.
  const houseNumber = address.match(/^\d+/)?.[0];
  const reference = `LOT-XFER-${houseNumber ?? address.replace(/\s+/g, "-")}`;

  const { data: existing } = await supabase
    .from("journal_entries")
    .select("id")
    .eq("reference", reference)
    .eq("status", "posted")
    .limit(1);
  if (existing && existing.length > 0) {
    return { error: `A lot transfer for this address is already posted (reference ${reference}). Reverse it first if it needs to be redone.` };
  }

  const entryDate = input.entryDate ?? new Date().toISOString().split("T")[0];
  const lineDescription = `Lot ${lotNumber} → ${address}`;

  const result = await postJournalEntry(
    supabase,
    {
      entry_date: entryDate,
      reference,
      description: `Lot transfer: ${lineDescription} (from ${source.name})`,
      status: "posted",
      source_type: "manual",
      user_id: user.id,
    },
    [
      {
        account_id: wipAccount.id,
        project_id: home.id,
        cost_code_id: lotCode.id,
        description: lineDescription,
        debit: amount,
        credit: 0,
      },
      {
        account_id: cipAccount.id,
        project_id: source.id,
        cost_code_id: allocationCode.id,
        description: lineDescription,
        debit: 0,
        credit: amount,
      },
    ]
  );

  if (result.error || !result.id) return { error: result.error ?? "Failed to post lot transfer" };

  revalidateAfterJournalEntry({ projectId: home.id });
  revalidateAfterJournalEntry({ projectId: source.id });
  return { id: result.id, reference };
}
