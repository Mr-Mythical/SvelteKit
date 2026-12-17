import type { RequestHandler } from './$types';
import { countSitemapGuilds } from '$lib/db/guilds';
import { sitemapIndexXml } from '$lib/server/characterSitemap';
import { guildSitemapFileCount } from '$lib/server/guildSitemap';
import { cachedSitemap, XML_HEADERS } from '$lib/server/sitemapXml';
import { logServerError } from '$lib/server/logger';

/**
 * Sitemap index for guild pages: one file per SITEMAP_GUILDS_PER_PAGE guilds,
 * most recently viewed first (see $lib/server/guildSitemap). /guild/all lists
 * the same guilds as links. Kept in Cloudflare's cache, so crawlers do not
 * open a database connection on every fetch. A failure answers 503, which is
 * not kept.
 */
export const GET: RequestHandler = (event) =>
	cachedSitemap(event, async () => {
		let files: number;
		try {
			files = guildSitemapFileCount(await countSitemapGuilds());
		} catch (err) {
			logServerError('sitemaps/guilds', 'count failed', err);
			return new Response('Sitemap unavailable', { status: 503 });
		}
		return new Response(sitemapIndexXml(files, 'guilds'), { headers: XML_HEADERS });
	});
