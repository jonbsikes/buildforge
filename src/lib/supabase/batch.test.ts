import { describe, expect, it, vi } from "vitest";
import { chunk, fetchAll, fetchInChunks, mapInBatches } from "./batch";

describe("chunk", () => {
  it("splits into groups of the given size", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
  it("returns no groups for an empty list", () => {
    expect(chunk([], 10)).toEqual([]);
  });
  it("rejects a non-positive size", () => {
    expect(() => chunk([1], 0)).toThrow();
  });
});

/** A fake table of `total` rows that honours range(from, to) like PostgREST. */
function fakeTable(total: number) {
  const rows = Array.from({ length: total }, (_, i) => ({ n: i }));
  return vi.fn(async (from: number, to: number) => ({
    data: rows.slice(from, to + 1),
    error: null,
  }));
}

describe("fetchAll", () => {
  it("reads past the 1,000-row cap", async () => {
    const page = fakeTable(2350);
    const { data, error } = await fetchAll(page);
    expect(error).toBeNull();
    expect(data).toHaveLength(2350);
    expect(data[2349]).toEqual({ n: 2349 });
    expect(page).toHaveBeenCalledTimes(3);
    expect(page).toHaveBeenNthCalledWith(1, 0, 999);
    expect(page).toHaveBeenNthCalledWith(2, 1000, 1999);
  });

  it("makes one request when everything fits in a page", async () => {
    const page = fakeTable(12);
    const { data } = await fetchAll(page);
    expect(data).toHaveLength(12);
    expect(page).toHaveBeenCalledTimes(1);
  });

  it("makes a second (empty) request when the table is exactly one page", async () => {
    const page = fakeTable(1000);
    const { data } = await fetchAll(page);
    expect(data).toHaveLength(1000);
    expect(page).toHaveBeenCalledTimes(2);
  });

  it("handles an empty table and a null data payload", async () => {
    expect((await fetchAll(fakeTable(0))).data).toEqual([]);
    expect((await fetchAll(async () => ({ data: null, error: null }))).data).toEqual([]);
  });

  it("stops and reports the error from a failed page", async () => {
    const page = vi
      .fn()
      .mockResolvedValueOnce({ data: Array(1000).fill({}), error: null })
      .mockResolvedValueOnce({ data: null, error: { message: "boom" } });
    const { data, error } = await fetchAll(page);
    expect(error).toEqual({ message: "boom" });
    expect(data).toHaveLength(1000);
    expect(page).toHaveBeenCalledTimes(2);
  });
});

describe("fetchInChunks", () => {
  it("never sends more than the chunk size in one filter", async () => {
    const ids = Array.from({ length: 505 }, (_, i) => `id-${i}`);
    const query = vi.fn(async (chunkIds: string[]) => ({
      data: chunkIds.map((id) => ({ id })),
      error: null,
    }));
    const { data, error } = await fetchInChunks(ids, query);
    expect(error).toBeNull();
    expect(data).toHaveLength(505);
    expect(query).toHaveBeenCalledTimes(6);
    for (const call of query.mock.calls) expect(call[0].length).toBeLessThanOrEqual(100);
  });

  it("de-duplicates ids and skips the query entirely when there are none", async () => {
    const query = vi.fn(async (chunkIds: string[]) => ({ data: chunkIds, error: null }));
    expect((await fetchInChunks([], query)).data).toEqual([]);
    expect(query).not.toHaveBeenCalled();
    expect((await fetchInChunks(["a", "a", "b"], query)).data).toEqual(["a", "b"]);
  });

  it("reports the first error", async () => {
    const query = vi.fn(async () => ({ data: null, error: { message: "Bad Request" } }));
    const { error } = await fetchInChunks(["a"], query);
    expect(error).toEqual({ message: "Bad Request" });
  });
});

describe("mapInBatches", () => {
  it("keeps input order and never runs more than the batch size at once", async () => {
    let running = 0;
    let peak = 0;
    const results = await mapInBatches([5, 1, 4, 2, 3, 6, 7], 3, async (n, index) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, n));
      running--;
      return `${index}:${n}`;
    });
    expect(results).toEqual(["0:5", "1:1", "2:4", "3:2", "4:3", "5:6", "6:7"]);
    expect(peak).toBe(3);
  });

  it("returns nothing for an empty list", async () => {
    expect(await mapInBatches([], 5, async () => 1)).toEqual([]);
  });
});
