import type { RequestHandler } from './$types';
import { guildPath } from '$lib/calculations/guildView';
import { absoluteUrl } from '$lib/data/siteRoutes';
import { SITEMAP_GUILDS_MAX, sitemapGuilds, type SitemapGuild } from '$lib/db/guilds';
import { XML_HEADERS, xmlEscape } from '$lib/server/characterSitemap';
import { logServerError } from '$lib/server/logger';

/**
 * Guild pages someone opened on the site, most recently viewed first. Capped
 * like character pages: a crawled guild with an old roster fetches it again.
 * /guild/all lists the same guilds as links.
 */

export const GET: RequestHandler = async () => {
	let guilds: SitemapGuild[];
	try {
		guilds = await sitemapGuilds(SITEMAP_GUILDS_MAX);
	} catch (error) {
		logServerError('sitemaps/guilds', 'list failed', error);
		return new Response('Sitemap unavailable', { status: 503 });
	}
	const entries = guilds
		.map(
			(g) => `  <url>
    <loc>${xmlEscape(absoluteUrl(guildPath(g)))}</loc>
    <lastmod>${g.rosterAt.toISOString().slice(0, 10)}</lastmod>
  </url>`
		)
		.join('\n');
	const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries}
</urlset>`;
	return new Response(xml, { headers: XML_HEADERS });
};
