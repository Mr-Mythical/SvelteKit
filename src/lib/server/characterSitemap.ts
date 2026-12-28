/**
 * Character pages in the sitemap: collected characters with a score, highest
 * first, capped so crawlers don't trigger more Battle.net lookups than the
 * site can afford (each first visit fetches the character from Battle.net).
 */
import { env } from '$lib/server/privateEnv';
import { characterPath } from '$lib/calculations/characterProfile';
import { absoluteUrl } from '$lib/data/siteRoutes';
import type { SitemapCharacter } from '$lib/db/playerCollection';
import { xmlEscape } from './sitemapXml';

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
 * route then answers 404 without asking the database.
 */
export function sitemapCharacterLimit(): number {
	const raw = env.CHARACTER_SITEMAP_MAX;
	const value = raw === undefined || raw === '' ? DEFAULT_MAX : Number(raw);
	return Number.isFinite(value) ? Math.min(HARD_MAX, Math.max(0, Math.floor(value))) : DEFAULT_MAX;
}

/**
 * How many sitemap files list this many characters: at least one, as a
 * sitemap index needs one <sitemap>. With no character yet, file 1 is an
 * empty urlset, so the index answers 200 and is kept in Cloudflare's cache
 * instead of a 404 that would count the characters again on every fetch.
 * The guild sitemap does the same.
 */
export function sitemapFileCount(characters: number): number {
	return Math.max(1, Math.ceil(Math.max(0, characters) / URLS_PER_FILE));
}

/**
 * The index of sitemap files `/sitemaps/<name>-1.xml` to `<name>-<files>.xml`
 * (characters unless named). The protocol needs at least one <sitemap> in an
 * index, so callers pass at least 1.
 */
export function sitemapIndexXml(files: number, name = 'characters'): string {
	const entries = Array.from(
		{ length: files },
		(_, i) => `  <sitemap>
    <loc>${xmlEscape(absoluteUrl(`/sitemaps/${name}-${i + 1}.xml`))}</loc>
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
