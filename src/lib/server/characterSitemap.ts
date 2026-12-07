/**
 * Character pages in the sitemap: collected characters with a score, highest
 * first, capped so crawlers don't trigger more Battle.net lookups than the
 * site can afford (each first visit fetches the character from Battle.net).
 */
import { env } from '$env/dynamic/private';
import { characterPath } from '$lib/calculations/characterProfile';
import { absoluteUrl } from '$lib/data/siteRoutes';
import type { SitemapCharacter } from '$lib/db/playerCollection';

/** URLs per sitemap file (the protocol allows 50,000). */
export const URLS_PER_FILE = 10_000;
const DEFAULT_MAX = 5_000;
const HARD_MAX = 500_000;

/** CHARACTER_SITEMAP_MAX, or 5,000. Set 0 to leave characters out. */
export function sitemapCharacterLimit(): number {
	const raw = env.CHARACTER_SITEMAP_MAX;
	const value = raw === undefined || raw === '' ? DEFAULT_MAX : Number(raw);
	return Number.isFinite(value) ? Math.min(HARD_MAX, Math.max(0, Math.floor(value))) : DEFAULT_MAX;
}

export function xmlEscape(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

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

export const XML_HEADERS = {
	'Content-Type': 'application/xml; charset=utf-8',
	'Cache-Control': 'public, max-age=21600'
};
