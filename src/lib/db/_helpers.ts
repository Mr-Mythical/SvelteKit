/**
 * Shared error-handling wrapper for Drizzle DB operations.
 *
 * # Contract
 *
 * Every exported DB function in `src/lib/db/*` is expected to wrap its work in
 * `dbOperation`. The contract is:
 *
 *   - Success → resolves with the typed value (the function's normal return).
 *   - Failure → logs once at the DB layer (with the `label`) and **rethrows**.
 *
 * Read functions that "have no result" return a domain-natural empty value
 * (`null`, `[]`, etc.) only when the query *succeeded* and produced no rows.
 * Errors are never silently translated to those empty values — callers are
 * responsible for catching and degrading UX (e.g. returning `apiError(...)`
 * from a route handler) so partial failures stay observable.
 *
 * Two reads in `playerCollection.ts` are documented exceptions:
 *
 *   - `fromSitemapList` (behind the sitemap and /character/top reads) falls
 *     back to a direct read of known_characters, but only when the stored
 *     list's table is missing (Postgres 42P01, before migration 0017). Any
 *     other error is still thrown.
 *   - `sitemapListing` answers 'unknown' instead of throwing, after logging,
 *     so a crawler's character page still loads when the lookup fails.
 */
export async function dbOperation<T>(label: string, fn: () => Promise<T>): Promise<T> {
	try {
		return await fn();
	} catch (error) {
		console.error(`[db] ${label} failed:`, error);
		throw error;
	}
}

/**
 * Most values to send in one statement. On Cloudflare a 900-member guild
 * roster written in one insert (about 8,000 values, some 150 KB) had its
 * database connection closed (CONNECTION_CLOSED), while a 109-member roster
 * (about 1,000 values) saved fine. Bulk writes stay within the size that works.
 */
export const MAX_STATEMENT_VALUES = 800;

/** Rows in chunks of at most MAX_STATEMENT_VALUES values, counting the first row's fields. */
export function statementChunks<T extends object>(rows: T[]): T[][] {
	if (rows.length === 0) return [];
	const columns = Math.max(1, Object.keys(rows[0]).length);
	const size = Math.max(1, Math.floor(MAX_STATEMENT_VALUES / columns));
	const chunks: T[][] = [];
	for (let i = 0; i < rows.length; i += size) chunks.push(rows.slice(i, i + size));
	return chunks;
}

/** Rows of a raw `db.execute(sql)` result, whichever shape the driver returns. */
export function rowsOf<T>(result: unknown): T[] {
	return (Array.isArray(result) ? result : (result as { rows: unknown[] }).rows) as T[];
}
