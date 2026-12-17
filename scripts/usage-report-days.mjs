// How many days `npm run usage:report [days]` covers. Kept apart from usage-report.mjs,
// which connects to the database as soon as it loads, so it can be tested on its own.

export const DEFAULT_DAYS = 30;
// Ten years. The value goes into a Postgres ::int cast, so a huge number must not reach it.
export const MAX_DAYS = 3650;

/**
 * A whole number of days between 1 and MAX_DAYS. Postgres rejects a fraction such as 7.5
 * as an int, so it is rounded down; a small positive value such as 0.5 still means one day.
 * No argument, or one that is not a number, gives DEFAULT_DAYS.
 * @param {string | undefined} arg
 * @returns {number}
 */
export function parseDays(arg) {
	if (arg === undefined || arg.trim() === '') return DEFAULT_DAYS;
	const parsed = Math.floor(Number(arg));
	if (!Number.isFinite(parsed)) return DEFAULT_DAYS;
	return Math.min(MAX_DAYS, Math.max(1, parsed));
}
