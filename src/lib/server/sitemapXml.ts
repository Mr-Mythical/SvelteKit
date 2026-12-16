/**
 * What the XML sitemaps share: their headers, escaping, and serving them from
 * Cloudflare's cache.
 *
 * On Cloudflare Pages Functions a Cache-Control header alone does not keep a
 * response at the edge: it only tells the crawler it may keep it. Without
 * `platform.caches.default` every crawler request runs the sitemap's query
 * and builds its XML again, which is the costly part of a 10 ms request.
 */
import { keptResponse } from './edgeCache';

/** How long a sitemap is kept, by crawlers and by Cloudflare's cache: 6 hours. */
export const SITEMAP_MAX_AGE_S = 6 * 60 * 60;

export const XML_HEADERS = {
	'Content-Type': 'application/xml; charset=utf-8',
	'Cache-Control': `public, max-age=${SITEMAP_MAX_AGE_S}`
};

export function xmlEscape(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

/**
 * The sitemap at this address from Cloudflare's cache, or `build`'s answer,
 * which is kept there when it is a 200. The key is the address without its
 * query, so a crawler adding `?x=1` cannot make the site build it again.
 * Without a cache (dev, tests) this is just `build()`.
 */
export async function cachedSitemap(
	event: { request: Request; platform?: App.Platform },
	build: () => Promise<Response>
): Promise<Response> {
	const cache = event.platform?.caches?.default;
	const url = new URL(event.request.url);
	const key = `${url.origin}${url.pathname}`;
	const kept = await keptResponse(cache, key);
	if (kept) return kept;

	const response = await build();
	if (cache && response.status === 200) {
		const put = cache.put(key, response.clone()).catch(() => undefined);
		event.platform?.context?.waitUntil(put);
	}
	return response;
}
