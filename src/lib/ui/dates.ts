/**
 * Dates as the site writes them: British order ('12 Nov', 'Thu 12 Nov'),
 * whatever the visitor's or the server's locale. The time zone is explicit
 * so the server render and the browser agree on the day.
 */

type DateInput = number | string | Date;

function toDate(value: DateInput): Date {
	return value instanceof Date ? value : new Date(value);
}

/** Day and month, e.g. '12 Nov'. */
export function shortDate(value: DateInput, timeZone = 'UTC'): string {
	return toDate(value).toLocaleDateString('en-GB', { month: 'short', day: 'numeric', timeZone });
}

/** Weekday, day and month, e.g. 'Thu 12 Nov'. */
export function longDate(value: DateInput, timeZone = 'UTC'): string {
	return toDate(value).toLocaleDateString('en-GB', {
		weekday: 'short',
		month: 'short',
		day: 'numeric',
		timeZone
	});
}

/** Short month name, e.g. 'Nov'. */
export function monthName(value: DateInput, timeZone = 'UTC'): string {
	return toDate(value).toLocaleDateString('en-GB', { month: 'short', timeZone });
}

/**
 * A time zone for each region, so a date that belongs to a region (such as
 * its weekly reset) reads as the day its players know. KR and TW reset at
 * 23:00 UTC on Wednesday, which is already Thursday morning there. The zone
 * is fixed per region, so the server and every browser still write the same
 * day. An unknown region falls back to UTC.
 */
const REGION_TIME_ZONES: Record<string, string> = {
	us: 'America/New_York',
	eu: 'Europe/Paris',
	kr: 'Asia/Seoul',
	tw: 'Asia/Taipei'
};

export function regionTimeZone(region: string): string {
	return REGION_TIME_ZONES[region.toLowerCase()] ?? 'UTC';
}
