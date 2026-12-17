import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { countSitemapCharacters } from '$lib/db/playerCollection';
import {
	sitemapCharacterLimit,
	sitemapFileCount,
	sitemapIndexXml
} from '$lib/server/characterSitemap';
import { cachedSitemap, XML_HEADERS } from '$lib/server/sitemapXml';
import { logServerError } from '$lib/server/logger';

/**
 * Sitemap index for character pages: one file per URLS_PER_FILE characters.
 * Kept in Cloudflare's cache, so crawlers do not open a database connection
 * on every fetch. A failure answers 503, which is not kept.
 */
export const GET: RequestHandler = (event) =>
	cachedSitemap(event, async () => {
		// CHARACTER_SITEMAP_MAX=0 turns the sitemap off. A 404 is not kept in the
		// cache, so answer it before the count: crawlers fetch this URL from
		// robots.txt, and each fetch would otherwise open a database connection.
		// For the same reason, no character yet still lists file 1 (an empty
		// urlset), so that answer is a 200 and is kept.
		const limit = sitemapCharacterLimit();
		if (limit === 0) error(404, 'Not Found');
		let files: number;
		try {
			files = sitemapFileCount(await countSitemapCharacters(limit));
		} catch (err) {
			logServerError('sitemaps/characters', 'count failed', err);
			return new Response('Sitemap unavailable', { status: 503 });
		}
		return new Response(sitemapIndexXml(files), { headers: XML_HEADERS });
	});
