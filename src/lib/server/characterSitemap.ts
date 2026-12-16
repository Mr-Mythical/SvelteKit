/**
 * Character pages in the sitemap: collected characters with a score, highest
 * first, capped so crawlers don't trigger more Battle.net lookups than the
 * site can afford (each first visit fetches the character from Battle.net).
 */
import { env } from '$env/dynamic/private';
import { characterPath } from '$lib/calculations/characterProfile';
import { absoluteUrl } from '$lib/data/siteRoutes';
import type { SitemapCharacter } from '$lib/db/playerCollection';
import { XML_HEADERS, xmlEscape } from './sitemapXml';

// Shared by every sitemap; kept here for the routes that import them from this file.
export { XML_HEADERS, xmlEscape };

/**
 * URLs per sitemap file. The protocol allows 50,000, but a request gets about
 * 10 ms of CPU, and reading and writing 10,000 rows took over 20 ms; 2,000
 * keeps a file well inside it. The index pages through the files.
 */
export const URLS_PER_FILE = 2_000;
const DEFAULT_MAX = 5_000;
const HARD_MAX = 500_000;

/**
 * CHARACTER_SITEMAP_MAX, or 5,000. Set 0 to leave characters out: the index
 * then has no file to list, and as an empty sitemap index is not valid, its
 * route answers 404.
 */
export function sitemapCharacterLimit(): number {
	const raw = env.CHARACTER_SITEMAP_MAX;
	const value = raw === undefined || raw === '' ? DEFAULT_MAX : Number(raw);
	return Number.isFinite(value) ? Math.min(HARD_MAX, Math.max(0, Math.floor(value))) : DEFAULT_MAX;
}

/** How many sitemap files list this many characters. */
export function sitemapFileCount(characters: number): number {
	return Math.ceil(Math.max(0, characters) / URLS_PER_FILE);
}

/**
 * The index of the character sitemap files. The protocol needs at least one
 * <sitemap> in an index, so with no file the route answers 404 instead.
 */
export function sitemapIndexXml(files: number): string {
	const entries = Array.from(
		{ length: files },
		(_, i) => `  <sitemap>
    <loc>${xmlEscape(absoluteUrl(`/sitemaps/characters-${i + 1}.xml`))}</loc>
  </sitemap>`
	).join('\n');
	return `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries}
</sitemapindex>`;
}

export function characterUrlsetXml(characters: SitemapCharacter[]): string {
	const entries = characters
		.map((c) => {
			const loc = xmlEscape(absoluteUrl(characterPath(c.region, c.realm, c.name)));
			const lastmod = c.scoreAt
				? `\n    <lastmod>${c.scoreAt.toISOString().slice(0, 10)}</lastmod>`
				: '';
			return `  <url>
    <loc>${loc}</loc>${lastmod}
  </url>`;
		})
		.join('\n');
	return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries}
</urlset>`;
}
