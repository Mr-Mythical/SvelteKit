/**
 * A query-string id (a boss, encounter or difficulty) as a positive whole
 * number, or null for anything else. parseInt would let "abc" through as NaN
 * and "12abc" as 12; NaN reaches Postgres and fails there with a 500, so the
 * routes check with this and answer 400 instead. Nine digits stays inside a
 * Postgres integer.
 */
export function parsePositiveId(raw: string | null | undefined): number | null {
	if (!raw || !/^\d{1,9}$/.test(raw)) return null;
	const id = Number(raw);
	return id > 0 ? id : null;
}
