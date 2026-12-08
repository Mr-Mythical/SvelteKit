import { beforeEach, describe, expect, it, vi } from 'vitest';

const DB = { connection: 'one' };
const profiles = vi.hoisted(() => ({ loadPublicProfile: vi.fn() }));
const season = vi.hoisted(() => ({ getScoreTiersWithin: vi.fn() }));
vi.mock('$lib/server/publicProfile', () => profiles);
vi.mock('$lib/server/raiderioSeason', () => season);
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => DB }));

import { GET } from '../+server';
import { SITE_LOGO } from '$lib/seo';

type Event = Parameters<typeof GET>[0];

const TIERS = [
	[3500, 'ff8000'],
	[3000, 'a335ee'],
	[2500, '0070dd'],
	[1500, '1eff00'],
	[200, 'ffffff']
];

function profile(changes: Record<string, unknown> = {}) {
	return {
		battletag: 'Thrall#1234',
		path: '/profile/Thrall-1234',
		public: true,
		owner: false,
		characters: [
			{ name: 'Thrall', href: '/character/eu/tarren-mill/thrall', score: 3250 },
			{ name: 'Jaina', href: '/character/eu/tarren-mill/jaina', score: 2900 }
		],
		main: null,
		...changes
	};
}

/** Cloudflare's cache, as far as the route uses it. */
function edgeCache() {
	const kept = new Map<string, Response>();
	return {
		kept,
		match: vi.fn(async (key: string) => kept.get(key)?.clone()),
		put: vi.fn(async (key: string, response: Response) => void kept.set(key, response))
	};
}

function call(tag: string, cache?: ReturnType<typeof edgeCache>, query = '') {
	const url = new URL(`https://mrmythical.com/profile/${tag}/card.png${query}`);
	const platform = cache
		? { caches: { default: cache }, context: { waitUntil: vi.fn() } }
		: undefined;
	return GET({ params: { tag }, url, platform } as unknown as Event) as Promise<Response>;
}

beforeEach(() => {
	vi.clearAllMocks();
	profiles.loadPublicProfile.mockResolvedValue(profile());
	season.getScoreTiersWithin.mockResolvedValue(TIERS);
});

describe('GET /profile/<BattleTag>/card.png', () => {
	it('draws the card of a public profile', async () => {
		const response = await call('Thrall-1234');
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('image/png');
		expect(response.headers.get('cache-control')).toBe('public, max-age=86400');
		const png = new Uint8Array(await response.arrayBuffer());
		expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
	});

	it('reads the profile as a visitor who is not signed in, on one connection', async () => {
		await call('thrall-1234');
		expect(profiles.loadPublicProfile).toHaveBeenCalledTimes(1);
		expect(profiles.loadPublicProfile).toHaveBeenCalledWith('thrall#1234', null, { db: DB });
	});

	it('has no image for a private or unknown profile', async () => {
		profiles.loadPublicProfile.mockResolvedValue(null);
		const cache = edgeCache();
		await expect(call('Thrall-1234', cache)).rejects.toMatchObject({ status: 404 });
		// Not even a kept one: the cache is not asked.
		expect(cache.match).not.toHaveBeenCalled();
	});

	it('answers 404 for an address that is not a BattleTag', async () => {
		for (const tag of ['Thrall', 'Thrall-12', '-1234', 'a b-1234']) {
			await expect(call(tag), tag).rejects.toMatchObject({ status: 404 });
		}
		expect(profiles.loadPublicProfile).not.toHaveBeenCalled();
	});

	it('sends the site logo when the colours or the letters are missing', async () => {
		season.getScoreTiersWithin.mockResolvedValue(null);
		await expect(call('Thrall-1234')).rejects.toMatchObject({ status: 302, location: SITE_LOGO });

		season.getScoreTiersWithin.mockResolvedValue(TIERS);
		profiles.loadPublicProfile.mockResolvedValue(profile({ battletag: '하늘#1234' }));
		await expect(call('하늘-1234')).rejects.toMatchObject({ status: 302, location: SITE_LOGO });
	});

	it('keeps a finished image and serves it for the same picture', async () => {
		const cache = edgeCache();
		const first = await call('Thrall-1234', cache, '?v=abc');
		expect(cache.put).toHaveBeenCalledTimes(1);
		const [key] = [...cache.kept.keys()];
		expect(key).toMatch(
			/^https:\/\/mrmythical\.com\/profile\/Thrall-1234\/card\.png\?k=[0-9a-z]+$/
		);

		// Whatever ?v= says, the same picture is the kept one.
		const again = await call('Thrall-1234', cache, '?v=other');
		expect(cache.put).toHaveBeenCalledTimes(1);
		expect(new Uint8Array(await again.arrayBuffer())).toEqual(
			new Uint8Array(await first.arrayBuffer())
		);
	});

	it('draws a new image as soon as the profile shows something else', async () => {
		const cache = edgeCache();
		await call('Thrall-1234', cache, '?v=abc');
		// A character was hidden: the same address must not serve the old picture.
		profiles.loadPublicProfile.mockResolvedValue(
			profile({ characters: profile().characters.slice(0, 1) })
		);
		await call('Thrall-1234', cache, '?v=abc');
		expect(cache.put).toHaveBeenCalledTimes(2);
		expect(cache.kept.size).toBe(2);
	});

	it('still draws when the cache fails', async () => {
		const cache = edgeCache();
		cache.match.mockRejectedValue(new Error('cache down'));
		cache.put.mockRejectedValue(new Error('cache down'));
		expect((await call('Thrall-1234', cache)).status).toBe(200);
	});
});
