import { describe, expect, it, vi } from "vitest";
import { postJournalEntry } from "./postEntry";

const HEADER = {
  entry_date: "2026-12-16",
  reference: "TEST-1",
  description: "test",
  status: "posted" as const,
  source_type: "manual",
  user_id: "user-1",
};

function fakeSupabase(result: { data: unknown; error: { message: string } | null }) {
  const rpc = vi.fn(async () => result);
  return { client: { rpc } as never, rpc };
}

describe("postJournalEntry", () => {
  it("refuses an entry with no lines without calling the database", async () => {
    const { client, rpc } = fakeSupabase({ data: "je-1", error: null });
    expect(await postJournalEntry(client, HEADER, [])).toEqual({ error: "Journal entry has no lines" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses an unbalanced entry without calling the database", async () => {
    const { client, rpc } = fakeSupabase({ data: "je-1", error: null });
    const res = await postJournalEntry(client, HEADER, [
      { account_id: "wip", debit: 100, credit: 0 },
      { account_id: "ap", debit: 0, credit: 99.99 },
    ]);
    expect(res.error).toMatch(/does not balance/);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("posts a balanced entry through the atomic RPC", async () => {
    const { client, rpc } = fakeSupabase({ data: "je-1", error: null });
    const res = await postJournalEntry(client, HEADER, [
      { account_id: "wip", project_id: "p1", debit: 588.27, credit: 0 },
      { account_id: "ap", debit: 0, credit: 588.27 },
    ]);
    expect(res).toEqual({ id: "je-1" });
    expect(rpc).toHaveBeenCalledTimes(1);
    const [name, args] = rpc.mock.calls[0] as unknown as [string, { p_lines: { project_id: string | null }[] }];
    expect(name).toBe("post_journal_entry");
    expect(args.p_lines).toHaveLength(2);
    expect(args.p_lines[1]!.project_id).toBeNull();
  });

  it("tolerates floating-point dust on a multi-line split", async () => {
    const { client } = fakeSupabase({ data: "je-2", error: null });
    const res = await postJournalEntry(client, HEADER, [
      { account_id: "a", debit: 0.1, credit: 0 },
      { account_id: "b", debit: 0.2, credit: 0 },
      { account_id: "c", debit: 0, credit: 0.3 },
    ]);
    expect(res).toEqual({ id: "je-2" });
  });

  it("surfaces a database error", async () => {
    const { client } = fakeSupabase({ data: null, error: { message: "permission denied" } });
    const res = await postJournalEntry(client, HEADER, [
      { account_id: "a", debit: 1, credit: 0 },
      { account_id: "b", debit: 0, credit: 1 },
    ]);
    expect(res).toEqual({ error: "permission denied" });
  });
});
