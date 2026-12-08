import { beforeEach, describe, expect, it, vi } from 'vitest';

const season = vi.hoisted(() => ({ getScoreTiersWithin: vi.fn() }));
vi.mock('$lib/server/raiderioSeason', () => season);

import { GET } from '../+server';
import { readOnly } from '$lib/server/__tests__/readOnlyResponse';
import { SITE_LOGO } from '$lib/seo';

type Event = Parameters<typeof GET>[0];

const TIERS = [
	[3500, 'ff8000'],
	[3000, 'a335ee'],
	[2500, '0070dd'],
	[1500, '1eff00'],
	[200, 'ffffff']
];

/** Cloudflare's cache, as far as the route uses it. */
function edgeCache() {
	const kept = new Map<string, Response>();
	return {
		kept,
		match: vi.fn(async (key: string) => {
			const hit = kept.get(key)?.clone();
			// What the cache hands out has read-only headers.
			return hit && readOnly(hit);
		}),
		put: vi.fn(async (key: string, response: Response) => void kept.set(key, response))
	};
}

function call(query: string, cache?: ReturnType<typeof edgeCache>) {
	const url = new URL(`https://mrmythical.com/gradient/card.png${query}`);
	const platform = cache
		? { caches: { default: cache }, context: { waitUntil: vi.fn() } }
		: undefined;
	return GET({ url, platform } as unknown as Event) as Promise<Response>;
}

const bytes = async (response: Response) => new Uint8Array(await response.arrayBuffer());

beforeEach(() => {
	vi.clearAllMocks();
	season.getScoreTiersWithin.mockResolvedValue(TIERS);
});

describe('GET /gradient/card.png', () => {
	it('draws the gradient of the scores in the address', async () => {
		const response = await call('?scores=3250,2900,2100');
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('image/png');
		expect(response.headers.get('cache-control')).toBe('public, max-age=86400');
		const png = await bytes(response);
		expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
	});

	it('draws the same image whatever order the scores come in', async () => {
		// Without a cache, so each of them is drawn.
		const drawn = await bytes(await call('?scores=3250,2900,2100'));
		for (const query of ['?scores=2100,2900,3250', '?scores=2900,3250,2100']) {
			expect(await bytes(await call(query)), query).toEqual(drawn);
		}
	});

	it('sends the site logo when the address has no score', async () => {
		for (const query of ['', '?scores=', '?scores=abc', '?scores=0', '?scores=99999']) {
			await expect(call(query), query).rejects.toMatchObject({
				status: 302,
				location: SITE_LOGO
			});
		}
		// Nothing to draw, so the colours are not asked for.
		expect(season.getScoreTiersWithin).not.toHaveBeenCalled();
	});

	it('sends the site logo when the score colours are missing', async () => {
		season.getScoreTiersWithin.mockResolvedValue(null);
		await expect(call('?scores=3250')).rejects.toMatchObject({ status: 302, location: SITE_LOGO });
	});

	it('keeps a finished image and serves it for the same picture', async () => {
		const cache = edgeCache();
		const first = await call('?scores=3250,2900', cache);
		expect(cache.put).toHaveBeenCalledTimes(1);
		const [key] = [...cache.kept.keys()];
		expect(key).toMatch(/^https:\/\/mrmythical\.com\/gradient\/card\.png\?k=[0-9a-z]+$/);
		// The key says what is drawn, not who asked or how the scores were written.
		expect(key).not.toContain('3250');

		// The same scores in another order, with spaces or decimals: the kept image.
		for (const query of ['?scores=2900,3250', '?scores=3250,%202900', '?scores=3250.2,2900&v=2']) {
			const again = await call(query, cache);
			expect(await bytes(again), query).toEqual(await bytes(first.clone()));
		}
		expect(cache.put).toHaveBeenCalledTimes(1);
	});

	it('hands out a kept image that still takes the headers every response gets', async () => {
		const cache = edgeCache();
		await call('?scores=3250,2900', cache);
		const again = await call('?scores=2900,3250', cache);
		expect(cache.put).toHaveBeenCalledTimes(1);
		expect(again.status).toBe(200);
		expect(again.headers.get('content-type')).toBe('image/png');
		// The security headers are set on it on its way out (hooks.server.ts).
		again.headers.set('X-Content-Type-Options', 'nosniff');
		expect(again.headers.get('X-Content-Type-Options')).toBe('nosniff');
	});

	it('draws a new image for other scores and for other colours', async () => {
		const cache = edgeCache();
		await call('?scores=3250,2900', cache);
		await call('?scores=3250,2900,2100', cache);
		expect(cache.kept.size).toBe(2);

		// Raider.IO moved its colours: the kept image is no longer the right one.
		season.getScoreTiersWithin.mockResolvedValue([[3600, 'ff8000'], ...TIERS.slice(1)]);
		await call('?scores=3250,2900', cache);
		expect(cache.kept.size).toBe(3);
	});

	it('reads no more scores than the page does', async () => {
		const cache = edgeCache();
		const forty = Array.from({ length: 40 }, (_, i) => 3500 - i * 50);
		await call(`?scores=${forty.join(',')}`, cache);
		// A forty-first score changes nothing.
		await call(`?scores=${[...forty, 400].join(',')}`, cache);
		expect(cache.kept.size).toBe(1);
	});

	it('still draws when the cache fails', async () => {
		const cache = edgeCache();
		cache.match.mockRejectedValue(new Error('cache down'));
		cache.put.mockRejectedValue(new Error('cache down'));
		expect((await call('?scores=3250', cache)).status).toBe(200);
	});
});
