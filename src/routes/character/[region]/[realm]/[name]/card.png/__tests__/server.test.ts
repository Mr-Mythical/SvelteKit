import { beforeEach, describe, expect, it, vi } from 'vitest';

const profileData = vi.hoisted(() => ({
	characterKeyFrom: (region: string, realm: string, name: string) =>
		region === 'eu' ? { region, realm, name: name.toLowerCase() } : null,
	loadCharacterProfile: vi.fn()
}));
const snapshots = vi.hoisted(() => ({ isCharacterHidden: vi.fn() }));
const card = vi.hoisted(() => ({
	canRenderName: vi.fn(),
	cardFacts: vi.fn(),
	renderCharacterCard: vi.fn()
}));
const season = vi.hoisted(() => ({ getScoreTiersWithin: vi.fn() }));
const db = vi.hoisted(() => ({ connection: 'one' }));

vi.mock('$lib/server/characterProfile', () => profileData);
vi.mock('$lib/db/characterSnapshots', () => snapshots);
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => db }));
vi.mock('$lib/server/og/characterCard', () => card);
vi.mock('$lib/server/raiderioSeason', () => season);

import { GET } from '../+server';
import { readOnly } from '$lib/server/__tests__/readOnlyResponse';
import { SITE_LOGO } from '$lib/seo';

type Event = Parameters<typeof GET>[0];

const KEY = { region: 'eu', realm: 'tarren-mill', name: 'thrall' };
const PROFILE = { data: { armory: { name: 'Thrall' } } };
const TIERS = [
	[3500, 'ff8000'],
	[200, 'ffffff']
];
const FACTS = { name: 'Thrall' };
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

/** Cloudflare's cache, as far as the route uses it: it keeps responses by address. */
function edgeCache() {
	const kept = new Map<string, Response>();
	return {
		kept,
		match: vi.fn(async (request: Request) => {
			const hit = kept.get(request.url)?.clone();
			// What the cache hands out has read-only headers.
			return hit && readOnly(hit);
		}),
		put: vi.fn(async (request: Request, response: Response) => void kept.set(request.url, response))
	};
}

function call(cache?: ReturnType<typeof edgeCache>, region = 'eu') {
	const request = new Request(
		`https://mrmythical.com/character/${region}/tarren-mill/thrall/card.png?v=1765180800000`
	);
	const platform = cache
		? { caches: { default: cache }, context: { waitUntil: vi.fn() } }
		: undefined;
	return GET({
		params: { region, realm: 'tarren-mill', name: 'Thrall' },
		request,
		platform
	} as unknown as Event) as Promise<Response>;
}

const bytes = async (response: Response) => new Uint8Array(await response.arrayBuffer());

beforeEach(() => {
	vi.clearAllMocks();
	snapshots.isCharacterHidden.mockResolvedValue(false);
	profileData.loadCharacterProfile.mockResolvedValue(PROFILE);
	season.getScoreTiersWithin.mockResolvedValue(TIERS);
	card.canRenderName.mockReturnValue(true);
	card.cardFacts.mockReturnValue(FACTS);
	card.renderCharacterCard.mockResolvedValue(PNG);
});

describe('GET /character/<region>/<realm>/<name>/card.png', () => {
	it('draws the stored copy of the character', async () => {
		const response = await call();
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('image/png');
		expect(response.headers.get('cache-control')).toBe('public, max-age=86400');
		expect(await bytes(response)).toEqual(PNG);

		// The stored copy only, on the connection the hidden check used.
		expect(snapshots.isCharacterHidden).toHaveBeenCalledWith(KEY, db);
		expect(profileData.loadCharacterProfile).toHaveBeenCalledWith(KEY, { storedOnly: true, db });
		expect(card.cardFacts).toHaveBeenCalledWith(PROFILE, TIERS);
		expect(card.renderCharacterCard).toHaveBeenCalledWith(FACTS);
	});

	it('has no image for an address that names no character', async () => {
		await expect(call(undefined, 'xx')).rejects.toMatchObject({ status: 404 });
		expect(snapshots.isCharacterHidden).not.toHaveBeenCalled();
	});

	it('sends the site logo without a stored copy, and for a name the fonts cannot draw', async () => {
		profileData.loadCharacterProfile.mockResolvedValueOnce(null);
		await expect(call()).rejects.toMatchObject({ status: 302, location: SITE_LOGO });

		card.canRenderName.mockReturnValue(false);
		await expect(call()).rejects.toMatchObject({ status: 302, location: SITE_LOGO });
		expect(card.renderCharacterCard).not.toHaveBeenCalled();
	});

	it('keeps a finished image and serves it for the same address', async () => {
		const cache = edgeCache();
		const first = await call(cache);
		expect(cache.put).toHaveBeenCalledTimes(1);

		const again = await call(cache);
		expect(await bytes(again)).toEqual(await bytes(first));
		// Neither read nor drawn a second time.
		expect(profileData.loadCharacterProfile).toHaveBeenCalledTimes(1);
		expect(card.renderCharacterCard).toHaveBeenCalledTimes(1);
		expect(cache.put).toHaveBeenCalledTimes(1);
	});

	it('hands out a kept image that still takes the headers every response gets', async () => {
		const cache = edgeCache();
		await call(cache);
		const again = await call(cache);
		expect(again.status).toBe(200);
		expect(again.headers.get('content-type')).toBe('image/png');
		// The security headers are set on it on its way out (hooks.server.ts).
		again.headers.set('X-Content-Type-Options', 'nosniff');
		expect(again.headers.get('X-Content-Type-Options')).toBe('nosniff');
	});

	it('has no image for a hidden page, even while one is kept', async () => {
		const cache = edgeCache();
		await call(cache);
		snapshots.isCharacterHidden.mockResolvedValue(true);
		cache.match.mockClear();

		await expect(call(cache)).rejects.toMatchObject({ status: 404 });
		expect(cache.match).not.toHaveBeenCalled();
	});

	it('still draws when the cache fails', async () => {
		const cache = edgeCache();
		cache.match.mockRejectedValue(new Error('cache down'));
		cache.put.mockRejectedValue(new Error('cache down'));
		expect((await call(cache)).status).toBe(200);
	});
});
