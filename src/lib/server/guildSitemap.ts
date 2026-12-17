/**
 * Guild pages in the sitemap: guilds someone opened on the site, most recently
 * viewed first, served as an index (/sitemaps/guilds.xml) and pages of
 * SITEMAP_GUILDS_PER_PAGE (/sitemaps/guilds-1.xml, ...). One file of all
 * SITEMAP_GUILDS_MAX guilds took about the 10 ms of CPU a request gets on a
 * cache miss, so it is split as the character sitemap is.
 */
import { guildPath } from '$lib/calculations/guildView';
import { absoluteUrl } from '$lib/data/siteRoutes';
import { SITEMAP_GUILDS_PER_PAGE, type SitemapGuild } from '$lib/db/guilds';
import { xmlEscape } from './sitemapXml';

/**
 * How many guild sitemap files list this many guilds. At least one, so the
 * index is never empty (an empty index is not valid, and a 404 is not kept in
 * Cloudflare's cache): with no guilds, the one file is an empty urlset.
 */
export function guildSitemapFileCount(guilds: number): number {
	return Math.max(1, Math.ceil(Math.max(0, guilds) / SITEMAP_GUILDS_PER_PAGE));
}

/** The sitemap XML for these guilds, each with the day its roster was last read. */
export function guildUrlsetXml(guilds: SitemapGuild[]): string {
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
