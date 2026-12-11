import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { guildPath } from '$lib/calculations/guildView';
import { countSitemapGuilds, directoryGuilds } from '$lib/db/guilds';
import {
	ALL_GUILDS_PATH,
	DIRECTORY_PAGE_SIZE,
	directoryPageCount,
	directoryPageNumber
} from '$lib/directory';
import { getUserDb } from '$lib/db/userDb';
import { logServerError } from '$lib/server/logger';

/**
 * The guilds in the sitemap, most recently viewed first, a hundred to a page.
 * Reading a page costs no Battle.net call: it shows what is stored.
 */
export const load: PageServerLoad = async ({ params }) => {
	const page = directoryPageNumber(params.page);
	if (page === null) error(404, 'Not Found');
	if (page === 'first') redirect(301, ALL_GUILDS_PATH);

	const offset = (page - 1) * DIRECTORY_PAGE_SIZE;
	let total: number;
	let rows;
	try {
		const db = getUserDb();
		[total, rows] = await Promise.all([
			countSitemapGuilds(undefined, db),
			directoryGuilds(offset, DIRECTORY_PAGE_SIZE, undefined, db)
		]);
	} catch (err) {
		logServerError('guild/all', 'list failed', err);
		error(503, "This list can't be loaded right now. Try again in a minute.");
	}
	const pages = directoryPageCount(total);
	if (page > pages) error(404, 'Not Found');

	return {
		page,
		pages,
		total,
		guilds: rows.map((g) => ({
			href: guildPath(g),
			name: g.name,
			realmName: g.realmName,
			region: g.region.toUpperCase()
		}))
	};
};
