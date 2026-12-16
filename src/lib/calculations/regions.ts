/**
 * The Battle.net regions the site covers. One list, so a new region (or one
 * that is dropped) is a change in one place for the search, the title
 * cutoffs, the weekly reset, team keys and guild keys alike.
 */
export const REGIONS = ['us', 'eu', 'kr', 'tw'] as const;
export type Region = (typeof REGIONS)[number];

export function isRegion(value: unknown): value is Region {
	return typeof value === 'string' && (REGIONS as readonly string[]).includes(value);
}
