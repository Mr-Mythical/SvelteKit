import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../+server';
import { readOnly } from '$lib/server/__tests__/readOnlyResponse';

type Event = Parameters<typeof GET>[0];

/** Cloudflare's cache, as far as the route uses it. */
function edgeCache() {
	const kept = new Map<string, Response>();
	return {
		kept,
		match: vi.fn(async (key: string) => {
			const hit = kept.get(key)?.clone();
			return hit && readOnly(hit);
		}),
		put: vi.fn(async (key: string, response: Response) => void kept.set(key, response))
	};
}

function call(itemId: string, cache?: ReturnType<typeof edgeCache>) {
	const waitUntil = vi.fn();
	const platform = cache ? { caches: { default: cache }, ctx: { waitUntil } } : undefined;
	const response = GET({
		params: { itemId },
		url: new URL(`https://example.test/api/gearing/item-icon/${itemId}?v=2`),
		platform
	} as unknown as Event) as Promise<Response>;
	return { response, waitUntil };
}

const fetchMock = vi.fn();
// Each test uses its own item ids: the route also keeps answers in memory.
let nextId = 700000;
const freshId = () => String(nextId++);

beforeEach(() => {
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('GET /api/gearing/item-icon/[itemId]', () => {
	it.each(['12.5', '1e5', '0x10', '0', '007', '-3', 'abc', '1234567890'])(
		'rejects the item id %s without asking Wowhead',
		async (id) => {
			const res = await call(id).response;
			expect(res.status).toBe(400);
			expect(fetchMock).not.toHaveBeenCalled();
		}
	);

	it('returns the icon and keeps it in the edge cache under one key per item', async () => {
		const id = freshId();
		fetchMock.mockResolvedValue(
			new Response(
				JSON.stringify({ icon: 'inv_test_icon', name: 'Test Blade', tooltip: '<table>...</table>' })
			)
		);
		const cache = edgeCache();
		const { response, waitUntil } = call(id, cache);
		const res = await response;
		expect(res.status).toBe(200);
		// Only the icon name: nothing reads Wowhead's name or tooltip HTML.
		expect(await res.json()).toEqual({ icon: 'inv_test_icon' });
		expect(res.headers.get('cache-control')).toContain('max-age=86400');
		expect(res.headers.get('x-gearing-icon-api')).toBeNull();
		expect(cache.put).toHaveBeenCalledTimes(1);
		expect(waitUntil).toHaveBeenCalledTimes(1);
		const [key, stored] = cache.put.mock.calls[0];
		expect(key).toBe(`https://example.test/api/gearing/item-icon/${id}?cache=2`);
		expect((stored as Response).headers.get('cache-control')).toBe('public, max-age=2592000');
		expect(await (stored as Response).json()).toEqual({ icon: 'inv_test_icon' });

		// This isolate now remembers the name, so a second ask needs no cache or Wowhead.
		const again = await call(id).response;
		expect(await again.json()).toEqual({ icon: 'inv_test_icon' });
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('answers from the edge cache without asking Wowhead', async () => {
		const id = freshId();
		const cache = edgeCache();
		cache.kept.set(
			`https://example.test/api/gearing/item-icon/${id}?cache=2`,
			Response.json({ icon: 'inv_kept_icon' }, { headers: { 'cache-control': 'max-age=2592000' } })
		);
		const res = await call(id, cache).response;
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ icon: 'inv_kept_icon' });
		// The edge lifetime is not passed on to the browser.
		expect(res.headers.get('cache-control')).toContain('max-age=86400');
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('keeps an item Wowhead does not know for a short time', async () => {
		const id = freshId();
		fetchMock.mockResolvedValue(new Response('not found', { status: 404 }));
		const cache = edgeCache();
		const res = await call(id, cache).response;
		expect(res.status).toBe(404);
		expect(res.headers.get('cache-control')).toBe('public, max-age=3600');
		const [, stored] = cache.put.mock.calls[0];
		expect((stored as Response).status).toBe(404);
		expect((stored as Response).headers.get('cache-control')).toBe('public, max-age=3600');

		// A second visitor gets the kept miss.
		const again = await call(id, cache).response;
		expect(again.status).toBe(404);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('treats an answer with no icon as missing', async () => {
		fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: 'nope' })));
		const res = await call(freshId()).response;
		expect(res.status).toBe(404);
	});

	it('gives the Wowhead call a time limit and drops the body of a refusal', async () => {
		let cancelled = false;
		fetchMock.mockResolvedValue(
			new Response(
				new ReadableStream({
					cancel() {
						cancelled = true;
					}
				}),
				{ status: 503 }
			)
		);
		const res = await call(freshId()).response;
		expect(res.status).toBe(502);
		expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
		expect(cancelled).toBe(true);
	});

	it('does not cache a Wowhead outage', async () => {
		fetchMock.mockResolvedValue(new Response('busy', { status: 503 }));
		const cache = edgeCache();
		const res = await call(freshId(), cache).response;
		expect(res.status).toBe(502);
		expect(cache.put).not.toHaveBeenCalled();
	});

	it('does not cache a failed fetch', async () => {
		fetchMock.mockRejectedValue(new Error('offline'));
		const cache = edgeCache();
		const res = await call(freshId(), cache).response;
		expect(res.status).toBe(502);
		expect(cache.put).not.toHaveBeenCalled();
	});

	it('works without an edge cache', async () => {
		fetchMock.mockResolvedValue(new Response(JSON.stringify({ icon: 'inv_plain' })));
		const res = await call(freshId()).response;
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ icon: 'inv_plain' });
	});
});
