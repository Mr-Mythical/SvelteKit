import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { sitemapCharacters } from '$lib/db/playerCollection';
import {
	characterUrlsetXml,
	sitemapCharacterLimit,
	URLS_PER_FILE
} from '$lib/server/characterSitemap';
import { cachedSitemap, XML_HEADERS } from '$lib/server/sitemapXml';
import { logServerError } from '$lib/server/logger';

/**
 * One page of character URLs, highest scores first. Reading and writing up to
 * URLS_PER_FILE rows is the costly part of a request, so the file is kept in
 * Cloudflare's cache. A 404 (thrown) and a 503 are not kept. Page 1 is an
 * empty urlset when no character has a score yet, since the index always
 * lists it.
 */
export const GET: RequestHandler = (event) =>
	cachedSitemap(event, async () => {
		const { params } = event;
		const page = Number(params.page);
		const limit = sitemapCharacterLimit();
		const offset = (page - 1) * URLS_PER_FILE;
		if (!/^[1-9]\d*$/.test(params.page) || offset >= limit) error(404, 'Not Found');

		try {
			const rows = await sitemapCharacters(offset, Math.min(URLS_PER_FILE, limit - offset), limit);
			if (rows.length === 0 && page > 1) error(404, 'Not Found');
			return new Response(characterUrlsetXml(rows), { headers: XML_HEADERS });
		} catch (err) {
			if (err && typeof err === 'object' && 'status' in err) throw err;
			logServerError('sitemaps/characters', 'page failed', err);
			return new Response('Sitemap unavailable', { status: 503 });
		}
	});
