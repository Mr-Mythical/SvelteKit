import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { characterPath } from '$lib/calculations/characterProfile';
import { countSitemapCharacters, directoryCharacters } from '$lib/db/playerCollection';
import {
	DIRECTORY_PAGE_SIZE,
	directoryPageCount,
	directoryPageNumber,
	TOP_CHARACTERS_PATH
} from '$lib/directory';
import { sitemapCharacterLimit } from '$lib/server/characterSitemap';
import { logServerError } from '$lib/server/logger';
import { realmName } from '$lib/server/siteSearch';

/** The list position a directory row carries, when it carries one. */
function listedRank(row: object): number | null {
	const rank = 'rank' in row ? row.rank : null;
	return typeof rank === 'number' && Number.isInteger(rank) && rank > 0 ? rank : null;
}

/**
 * The characters in the sitemap, highest Mythic+ score first, a hundred to a
 * page. Reading a page costs no Battle.net call: it shows what is stored.
 */
export const load: PageServerLoad = async ({ params }) => {
	const page = directoryPageNumber(params.page);
	if (page === null) error(404, 'Not Found');
	if (page === 'first') redirect(301, TOP_CHARACTERS_PATH);

	const cap = sitemapCharacterLimit();
	const offset = (page - 1) * DIRECTORY_PAGE_SIZE;
	let total: number;
	let rows;
	try {
		const now = new Date();
		[total, rows] = await Promise.all([
			countSitemapCharacters(cap, now),
			directoryCharacters(offset, DIRECTORY_PAGE_SIZE, cap, now)
		]);
	} catch (err) {
		logServerError('character/top', 'list failed', err);
		error(503, "This list can't be loaded right now. Try again in a minute.");
	}
	const pages = directoryPageCount(total);
	if (page > pages) error(404, 'Not Found');

	return {
		page,
		pages,
		total,
		characters: rows.map((c, index) => ({
			// The character's place on the stored list when the query gives it: a
			// character hidden since the list was built leaves its number out
			// instead of shifting every rank after it. Otherwise (the fallback
			// query, which already leaves hidden characters out) the row's place.
			rank: listedRank(c) ?? offset + index + 1,
			href: characterPath(c.region, c.realm, c.name),
			name: c.displayName,
			className: c.className,
			specName: c.specName,
			realmName: realmName(c.region, c.realm),
			region: c.region.toUpperCase(),
			score: Math.round(c.score)
		}))
	};
};
