import type { RequestHandler } from './$types';
import { guildPath } from '$lib/calculations/guildView';
import { absoluteUrl } from '$lib/data/siteRoutes';
import { SITEMAP_GUILDS_MAX, sitemapGuilds, type SitemapGuild } from '$lib/db/guilds';
import { cachedSitemap, XML_HEADERS, xmlEscape } from '$lib/server/sitemapXml';
import { logServerError } from '$lib/server/logger';

/** The sitemap XML for these guilds, each with the day its roster was last read. */
function guildUrlsetXml(guilds: SitemapGuild[]): string {
	const entries = guilds
		.map(
			(g) => `  <url>
    <loc>${xmlEscape(absoluteUrl(guildPath(g)))}</loc>
    <lastmod>${g.rosterAt.toISOString().slice(0, 10)}</lastmod>
  </url>`
		)
		.join('\n');
	return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries}
</urlset>`;
}

/**
 * Guild pages someone opened on the site, most recently viewed first. Capped
 * like character pages: a crawled guild with an old roster fetches it again.
 * /guild/all lists the same guilds as links. Building the list for the cap is
 * the costly part of a request, so it is kept in Cloudflare's cache and built
 * at most once per data centre in SITEMAP_MAX_AGE_S. A failure answers 503,
 * which is not kept.
 */
export const GET: RequestHandler = (event) =>
	cachedSitemap(event, async () => {
		let guilds: SitemapGuild[];
		try {
			guilds = await sitemapGuilds(SITEMAP_GUILDS_MAX);
		} catch (err) {
			logServerError('sitemaps/guilds', 'list failed', err);
			return new Response('Sitemap unavailable', { status: 503 });
		}
		return new Response(guildUrlsetXml(guilds), { headers: XML_HEADERS });
	});
