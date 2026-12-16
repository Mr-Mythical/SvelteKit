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
