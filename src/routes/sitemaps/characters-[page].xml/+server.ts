import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { sitemapCharacters } from '$lib/db/playerCollection';
import {
	characterUrlsetXml,
	sitemapCharacterLimit,
	URLS_PER_FILE,
	XML_HEADERS
} from '$lib/server/characterSitemap';
import { logServerError } from '$lib/server/logger';

/** One page of character URLs, highest scores first. */
export const GET: RequestHandler = async ({ params }) => {
	const page = Number(params.page);
	const limit = sitemapCharacterLimit();
	const offset = (page - 1) * URLS_PER_FILE;
	if (!/^[1-9]\d*$/.test(params.page) || offset >= limit) error(404, 'Not Found');

	try {
		const rows = await sitemapCharacters(offset, Math.min(URLS_PER_FILE, limit - offset), limit);
		if (rows.length === 0) error(404, 'Not Found');
		return new Response(characterUrlsetXml(rows), { headers: XML_HEADERS });
	} catch (err) {
		if (err && typeof err === 'object' && 'status' in err) throw err;
		logServerError('sitemaps/characters', 'page failed', err);
		return new Response('Sitemap unavailable', { status: 503 });
	}
};
