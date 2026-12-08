import { describe, expect, it, vi } from 'vitest';
import { keptResponse } from '../edgeCache';
import { readOnly } from './readOnlyResponse';

const KEY = 'https://mrmythical.com/character/eu/tarren-mill/thrall/gradient.png?k=abc';

/** Cloudflare's cache, answering every key with this response. */
function cacheWith(response: Response | undefined) {
	const match = vi.fn(async () => response);
	return { match, cache: { match } as unknown as Cache };
}

const image = () =>
	new Response('png bytes', {
		headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' }
	});

describe('keptResponse', () => {
	it('hands out the kept response as a copy that takes new headers', async () => {
		const kept = readOnly(image());
		// What the cache hands out refuses changes, as it does on Cloudflare.
		expect(() => kept.headers.set('X-Frame-Options', 'SAMEORIGIN')).toThrow(TypeError);

		const { cache, match } = cacheWith(kept);
		const response = (await keptResponse(cache, KEY))!;
		expect(match).toHaveBeenCalledWith(KEY);

		response.headers.set('X-Frame-Options', 'SAMEORIGIN');
		expect(response.headers.get('X-Frame-Options')).toBe('SAMEORIGIN');
		// The rest is what was kept.
		expect(response.status).toBe(200);
		expect(response.headers.get('Content-Type')).toBe('image/png');
		expect(response.headers.get('Cache-Control')).toBe('public, max-age=86400');
		expect(await response.text()).toBe('png bytes');
	});

	it('looks a request up as well as an address', async () => {
		const { cache, match } = cacheWith(readOnly(image()));
		const request = new Request(KEY);
		expect(await keptResponse(cache, request)).toBeInstanceOf(Response);
		expect(match).toHaveBeenCalledWith(request);
	});

	it('has nothing without a cache or without a kept response', async () => {
		expect(await keptResponse(undefined, KEY)).toBeUndefined();
		expect(await keptResponse(cacheWith(undefined).cache, KEY)).toBeUndefined();
	});

	it('has nothing when the cache fails', async () => {
		const failing = {
			match: vi.fn(async () => {
				throw new Error('cache down');
			})
		} as unknown as Cache;
		expect(await keptResponse(failing, KEY)).toBeUndefined();
	});
});
