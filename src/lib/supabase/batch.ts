/**
 * Helpers for reading more data than a single PostgREST request can carry.
 *
 * Two hard limits apply to every `supabase.from(...).select(...)` call:
 *
 *  1. Row cap — the API returns at most 1,000 rows per request and does NOT
 *     report an error when it truncates. A read of a table that keeps growing
 *     (invoices, line items, journal lines, build stages…) silently starts
 *     returning partial data, so any total computed from it is wrong.
 *     `.limit(n)` with n > 1000 does not lift the cap. Use `fetchAll`.
 *
 *  2. URL length — filters travel in the request URL. An `.in("id", ids)` with
 *     a few hundred UUIDs outgrows the gateway limit and the request fails
 *     with a bare "Bad Request". Use `fetchInChunks`.
 */

/** Rows per request. Matches the API's row cap. */
export const PAGE_SIZE = 1000;

/** IDs per `.in()` filter. 100 UUIDs ≈ 3.7 KB of URL — far below the limit. */
export const ID_CHUNK_SIZE = 100;

type QueryError = { message: string };
type QueryResult<T> = { data: T[] | null; error: QueryError | null };

export function chunk<T>(items: readonly T[], size: number = ID_CHUNK_SIZE): T[][] {
  if (size <= 0) throw new Error("chunk size must be positive");
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Read every row of a query, one page at a time.
 *
 * `page` must build a FRESH query on each call and end it with
 * `.range(from, to)`. Give the query a deterministic order (add `.order("id")`
 * as a tiebreaker when the main sort column is not unique) — without one,
 * rows can repeat or go missing across page boundaries.
 *
 *   const { data, error } = await fetchAll((from, to) =>
 *     supabase.from("invoice_line_items").select("invoice_id, amount")
 *       .order("id").range(from, to));
 */
export async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<QueryResult<T>>,
  pageSize: number = PAGE_SIZE
): Promise<{ data: T[]; error: QueryError | null }> {
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await page(from, from + pageSize - 1);
    if (error) return { data: rows, error };
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < pageSize) return { data: rows, error: null };
  }
}

/**
 * Run an `.in()`-filtered query once per chunk of IDs (in parallel) and
 * concatenate the results. Row order across chunks is not preserved — sort in
 * code afterwards if order matters. Each chunk is itself paged, so a chunk
 * that matches more than 1,000 rows is still read completely when `query`
 * accepts the optional range arguments.
 *
 *   const { data, error } = await fetchInChunks(invoiceIds, (ids) =>
 *     supabase.from("invoice_line_items").select("invoice_id, amount")
 *       .in("invoice_id", ids));
 */
export async function fetchInChunks<Id, T>(
  ids: readonly Id[],
  query: (ids: Id[]) => PromiseLike<QueryResult<T>>,
  size: number = ID_CHUNK_SIZE
): Promise<{ data: T[]; error: QueryError | null }> {
  if (ids.length === 0) return { data: [], error: null };
  const unique = [...new Set(ids)];
  const results = await Promise.all(chunk(unique, size).map((c) => query(c)));
  const rows: T[] = [];
  for (const r of results) {
    if (r.error) return { data: rows, error: r.error };
    rows.push(...(r.data ?? []));
  }
  return { data: rows, error: null };
}

/**
 * Run an async step for every item, `size` at a time. Use for independent
 * per-row writes (one UPDATE per row with different values) that would
 * otherwise wait on each other in a `for … await` loop. Results keep the
 * input order. Not for steps that must happen in sequence.
 */
export async function mapInBatches<T, R>(
  items: readonly T[],
  size: number,
  step: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results: R[] = [];
  for (const [batchIndex, batch] of chunk(items, size).entries()) {
    results.push(...(await Promise.all(batch.map((item, i) => step(item, batchIndex * size + i)))));
  }
  return results;
}
