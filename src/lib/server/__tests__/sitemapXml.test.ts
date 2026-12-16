import { describe, expect, it, vi } from 'vitest';
import { cachedSitemap, XML_HEADERS, xmlEscape } from '../sitemapXml';
import { readOnly } from './readOnlyResponse';

const KEY = 'https://mrmythical.com/sitemaps/characters-1.xml';

/** Cloudflare's cache holding `kept` (or nothing), and the platform around it. */
function platformWith(kept?: Response) {
	const match = vi.fn(async () => kept);
	const put = vi.fn(async () => undefined);
	const waitUntil = vi.fn();
	const platform = {
		caches: { default: { match, put } },
		context: { waitUntil }
	} as unknown as App.Platform;
	return { platform, match, put, waitUntil };
}

const xml = () => new Response('<urlset/>', { headers: XML_HEADERS });

describe('cachedSitemap', () => {
	it('builds the sitemap once and keeps it in the cache after the response', async () => {
		const { platform, match, put, waitUntil } = platformWith();
		const build = vi.fn(async () => xml());
		const response = await cachedSitemap({ request: new Request(KEY), platform }, build);
		expect(await response.text()).toBe('<urlset/>');
		expect(match).toHaveBeenCalledWith(KEY);
		expect(build).toHaveBeenCalledTimes(1);
		expect(put).toHaveBeenCalledWith(KEY, expect.any(Response));
		expect(waitUntil).toHaveBeenCalledTimes(1);
	});

	it('answers from the cache without building, as a copy that takes new headers', async () => {
		const { platform, put } = platformWith(readOnly(xml()));
		const build = vi.fn(async () => xml());
		const response = await cachedSitemap({ request: new Request(KEY), platform }, build);
		expect(build).not.toHaveBeenCalled();
		expect(put).not.toHaveBeenCalled();
		response.headers.set('X-Frame-Options', 'DENY');
		expect(await response.text()).toBe('<urlset/>');
	});

	it('keys the cache by address without the query, so a query cannot force a build', async () => {
		const { platform, match } = platformWith(readOnly(xml()));
		await cachedSitemap({ request: new Request(`${KEY}?bust=1`), platform }, async () => xml());
		expect(match).toHaveBeenCalledWith(KEY);
	});

	it('does not keep an error answer', async () => {
		const { platform, put } = platformWith();
		const response = await cachedSitemap({ request: new Request(KEY), platform }, async () => {
			return new Response('Sitemap unavailable', { status: 503 });
		});
		expect(response.status).toBe(503);
		expect(put).not.toHaveBeenCalled();
	});

	it('just builds without a cache', async () => {
		const response = await cachedSitemap({ request: new Request(KEY) }, async () => xml());
		expect(await response.text()).toBe('<urlset/>');
	});
});

describe('sitemap XML', () => {
	it('escapes the five XML characters', () => {
		expect(xmlEscape(`a&b<c>d"e'f`)).toBe('a&amp;b&lt;c&gt;d&quot;e&apos;f');
	});

	it('lets crawlers and the cache keep a sitemap for six hours', () => {
		expect(XML_HEADERS['Cache-Control']).toBe('public, max-age=21600');
	});
});
