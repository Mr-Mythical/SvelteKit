import type { RequestHandler } from './$types';
import { countSitemapCharacters } from '$lib/db/playerCollection';
import {
	sitemapCharacterLimit,
	sitemapIndexXml,
	URLS_PER_FILE,
	XML_HEADERS
} from '$lib/server/characterSitemap';
import { logServerError } from '$lib/server/logger';

/** Sitemap index for character pages: one file per 10,000 characters. */
export const GET: RequestHandler = async () => {
	let files = 0;
	try {
		const total = Math.min(sitemapCharacterLimit(), await countSitemapCharacters());
		files = Math.ceil(total / URLS_PER_FILE);
	} catch (error) {
		logServerError('sitemaps/characters', 'count failed', error);
		return new Response('Sitemap unavailable', { status: 503 });
	}
	return new Response(sitemapIndexXml(files), { headers: XML_HEADERS });
};
