import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { SITEMAP_GUILDS_MAX, SITEMAP_GUILDS_PER_PAGE, sitemapGuildPage } from '$lib/db/guilds';
import { guildUrlsetXml } from '$lib/server/guildSitemap';
import { cachedSitemap, XML_HEADERS } from '$lib/server/sitemapXml';
import { logServerError } from '$lib/server/logger';

/**
 * One page of guild URLs, most recently viewed first. Reading and writing the
 * rows is the costly part of a request, so the file is kept in Cloudflare's
 * cache. A 404 (thrown) and a 503 are not kept. Page 1 is an empty urlset
 * when no guild is stored, since the index always lists it.
 */
export const GET: RequestHandler = (event) =>
	cachedSitemap(event, async () => {
		const { params } = event;
		const page = Number(params.page);
		const offset = (page - 1) * SITEMAP_GUILDS_PER_PAGE;
		if (!/^[1-9]\d*$/.test(params.page) || offset >= SITEMAP_GUILDS_MAX) error(404, 'Not Found');

		try {
			const rows = await sitemapGuildPage(offset, SITEMAP_GUILDS_PER_PAGE, SITEMAP_GUILDS_MAX);
			if (rows.length === 0 && page > 1) error(404, 'Not Found');
			return new Response(guildUrlsetXml(rows), { headers: XML_HEADERS });
		} catch (err) {
			if (err && typeof err === 'object' && 'status' in err) throw err;
			logServerError('sitemaps/guilds', 'page failed', err);
			return new Response('Sitemap unavailable', { status: 503 });
		}
	});
