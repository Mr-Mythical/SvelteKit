import { afterEach, expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';

const runtime = vi.hoisted(() => ({ waitUntil: vi.fn() }));
vi.mock('cloudflare:workers', () => runtime);

import { providePlatform } from '../cloudflarePlatform';

afterEach(() => vi.unstubAllGlobals());

function eventWith(cf?: object) {
	const request = Object.assign(new Request('http://localhost/'), { cf });
	return { request, platform: undefined } as unknown as RequestEvent;
}

it("gives a request Cloudflare's cache, its background work and the visitor's country", () => {
	const kept = {};
	vi.stubGlobal('caches', { default: kept });
	const event = eventWith({ country: 'DK' });
	providePlatform(event);

	expect(event.platform?.caches.default).toBe(kept);
	expect(event.platform?.cf?.country).toBe('DK');
	const work = Promise.resolve();
	event.platform?.ctx.waitUntil(work);
	expect(runtime.waitUntil).toHaveBeenCalledWith(work);
});

it('has no cache outside Cloudflare, which every route allows for', () => {
	const event = eventWith();
	providePlatform(event);
	expect(event.platform?.caches?.default).toBeUndefined();
});
