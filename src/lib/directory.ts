/**
 * The list pages that link to every character and guild in the sitemaps
 * (/character/top, /guild/all), so none of those pages is reachable from the
 * sitemap alone.
 */

export const DIRECTORY_PAGE_SIZE = 100;

export const TOP_CHARACTERS_PATH = '/character/top';
export const ALL_GUILDS_PATH = '/guild/all';

/** How many pages `total` entries fill; an empty list still has its first page. */
export function directoryPageCount(total: number, size: number = DIRECTORY_PAGE_SIZE): number {
	return Math.max(1, Math.ceil(Math.max(0, total) / size));
}

/**
 * The page a route's optional number names. No number is page 1; "1" is
 * 'first', because page 1 has one address, the one without a number. Null for
 * anything that is not a page number.
 */
export function directoryPageNumber(param: string | undefined): number | 'first' | null {
	if (param === undefined || param === '') return 1;
	if (!/^[1-9]\d{0,5}$/.test(param)) return null;
	const page = Number(param);
	return page === 1 ? 'first' : page;
}

/** The address of a page of a list: the bare path for page 1. */
export function directoryPagePath(base: string, page: number): string {
	return page <= 1 ? base : `${base}/${page}`;
}

/** "101 to 200", the entries a page shows out of `total`. */
export function directoryRange(
	page: number,
	total: number,
	size: number = DIRECTORY_PAGE_SIZE
): { from: number; to: number } {
	const from = Math.min(total, (page - 1) * size + 1);
	return { from, to: Math.min(total, page * size) };
}
