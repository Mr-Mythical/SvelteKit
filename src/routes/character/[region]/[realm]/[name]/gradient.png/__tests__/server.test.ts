import { beforeEach, describe, expect, it, vi } from 'vitest';

const profileData = vi.hoisted(() => ({
	characterKeyFrom: (region: string, realm: string, name: string) =>
		region === 'eu' ? { region, realm, name: name.toLowerCase() } : null,
	loadCharacterProfile: vi.fn()
}));
const snapshots = vi.hoisted(() => ({ isCharacterHidden: vi.fn() }));
const accounts = vi.hoisted(() => ({ loadCharacterAccount: vi.fn() }));
const season = vi.hoisted(() => ({ getScoreTiersWithin: vi.fn() }));
const known = vi.hoisted(() => ({ getKnownCharacter: vi.fn() }));
const db = vi.hoisted(() => ({ connection: 'one' }));
const env = vi.hoisted(() => ({ AUTH_SECRET: 'test-secret' as string | undefined }));
const card = vi.hoisted(() => ({ canRenderName: vi.fn() }));

vi.mock('$lib/server/characterProfile', () => profileData);
vi.mock('$lib/db/characterSnapshots', () => snapshots);
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => db }));
vi.mock('$lib/server/publicProfile', () => accounts);
vi.mock('$lib/server/raiderioSeason', () => season);
vi.mock('$lib/db/playerCollection', () => known);
vi.mock('$lib/server/privateEnv', () => ({ env }));
vi.mock('$lib/server/og/characterCard', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/server/og/characterCard')>();
	card.canRenderName.mockImplementation(actual.canRenderName);
	return { ...actual, canRenderName: card.canRenderName };
});
vi.mock('$lib/server/siteSearch', () => ({
	realmName: (_region: string, slug: string) => (slug === 'tarren-mill' ? 'Tarren Mill' : slug)
}));

import { GET } from '../+server';
import { readOnly } from '$lib/server/__tests__/readOnlyResponse';

type Event = Parameters<typeof GET>[0];

const KEY = { region: 'eu', realm: 'tarren-mill', name: 'thrall' };
const PROFILE = {
	data: { armory: { name: 'Thrall', realm: 'Tarren Mill', characterClass: 'Shaman' } }
};
const ACCOUNT = { scores: [3250, 2900, 2100], characters: 3, public: true };
const TIERS = [
	[3500, 'ff8000'],
	[3000, 'a335ee'],
	[2500, '0070dd'],
	[1500, '1eff00'],
	[200, 'ffffff']
];
const CARD = '/character/eu/tarren-mill/thrall/card.png';
const ADDRESS = 'https://mrmythical.com/character/eu/tarren-mill/thrall/gradient.png?v=abc';

/** Cloudflare's cache, as far as the route uses it. */
function edgeCache() {
	const kept = new Map<string, Response>();
	return {
		kept,
		match: vi.fn(async (key: string) => {
			const hit = kept.get(key)?.clone();
			return hit && readOnly(hit);
		}),
		put: vi.fn(async (key: string, response: Response) => {
			// Cloudflare's cache refuses responses marked private.
			if (/private/.test(response.headers.get('cache-control') ?? '')) {
				throw new TypeError('Cache.put: private response');
			}
			kept.set(key, response);
		})
	};
}

function call(cache?: ReturnType<typeof edgeCache>, region = 'eu') {
	const url = new URL(ADDRESS.replace('/eu/', `/${region}/`));
	const platform = cache ? { caches: { default: cache }, ctx: { waitUntil: vi.fn() } } : undefined;
	return GET({
		params: { region, realm: 'tarren-mill', name: 'Thrall' },
		url,
		platform
	} as unknown as Event) as Promise<Response>;
}

const bytes = async (response: Response) => new Uint8Array(await response.arrayBuffer());

beforeEach(() => {
	vi.clearAllMocks();
	env.AUTH_SECRET = 'test-secret';
	snapshots.isCharacterHidden.mockResolvedValue(false);
	profileData.loadCharacterProfile.mockResolvedValue(PROFILE);
	accounts.loadCharacterAccount.mockResolvedValue(ACCOUNT);
	season.getScoreTiersWithin.mockResolvedValue(TIERS);
	known.getKnownCharacter.mockResolvedValue(null);
});

describe('GET /character/…/gradient.png', () => {
	it('draws the gradient of the account the character is on, from stored data', async () => {
		const response = await call();
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('image/png');
		expect([...(await bytes(response)).subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
		expect(profileData.loadCharacterProfile).toHaveBeenCalledWith(KEY, { storedOnly: true, db });
	});

	it('reads the account as a visitor would, so a private profile is never drawn', async () => {
		await call();
		expect(accounts.loadCharacterAccount).toHaveBeenCalledWith(KEY, 'Thrall', {
			viewerId: null,
			db
		});

		accounts.loadCharacterAccount.mockResolvedValue(null);
		await expect(call()).rejects.toMatchObject({ status: 302, location: CARD });
	});

	it('answers 404 for a hidden page before anything else', async () => {
		snapshots.isCharacterHidden.mockResolvedValue(true);
		await expect(call()).rejects.toMatchObject({ status: 404 });
		expect(accounts.loadCharacterAccount).not.toHaveBeenCalled();
	});

	it('draws a character with no stored page from what the site knows of it', async () => {
		profileData.loadCharacterProfile.mockResolvedValueOnce(null);
		known.getKnownCharacter.mockResolvedValueOnce({
			displayName: 'Thrall',
			className: 'Shaman',
			specName: null,
			level: 90,
			score: 3250
		});
		const response = await call();
		expect(response.status).toBe(200);
		expect(known.getKnownCharacter).toHaveBeenCalledWith(KEY, db);
		expect(accounts.loadCharacterAccount).toHaveBeenCalledWith(KEY, 'Thrall', {
			viewerId: null,
			db
		});
	});

	it('sends the character’s own image without a stored copy, a score or the colours', async () => {
		profileData.loadCharacterProfile.mockResolvedValueOnce(null);
		await expect(call()).rejects.toMatchObject({ status: 302, location: CARD });

		accounts.loadCharacterAccount.mockResolvedValueOnce({ ...ACCOUNT, scores: [] });
		await expect(call()).rejects.toMatchObject({ status: 302, location: CARD });

		season.getScoreTiersWithin.mockResolvedValueOnce(null);
		await expect(call()).rejects.toMatchObject({ status: 302, location: CARD });
	});

	it('keeps a drawn image and hands it out again until the gradient changes', async () => {
		const cache = edgeCache();
		const first = await bytes(await call(cache));
		expect(cache.put).toHaveBeenCalledTimes(1);
		const again = await call(cache);
		expect(await bytes(again)).toEqual(first);
		expect(cache.put).toHaveBeenCalledTimes(1);

		accounts.loadCharacterAccount.mockResolvedValue({ ...ACCOUNT, scores: [3300, 2900, 2100] });
		await call(cache);
		expect(cache.put).toHaveBeenCalledTimes(2);
	});

	it('tells browsers and the adapter’s cache the image is private', async () => {
		const response = await call(edgeCache());
		expect(response.headers.get('cache-control')).toBe('private, max-age=86400');
	});

	it('keeps the image under a key no visitor can work out, as public, and hands it out as private', async () => {
		const cache = edgeCache();
		await call(cache);
		const [keptUnder, keptCopy] = cache.put.mock.calls[0];
		// Never the request's own address, which the adapter's worker looks up before any route runs.
		expect(keptUnder).not.toBe(ADDRESS);
		expect(String(keptUnder)).toMatch(
			/^https:\/\/mrmythical\.com\/character\/eu\/tarren-mill\/thrall\/gradient\.png\?kept=[0-9a-f]{32}$/
		);
		expect(keptCopy.headers.get('cache-control')).toBe('public, max-age=86400');
		for (const guess of [ADDRESS, ADDRESS.replace('?v=abc', '?k=abc')]) {
			expect(await cache.match(guess)).toBeUndefined();
		}

		const again = await call(cache);
		expect(again.headers.get('cache-control')).toBe('private, max-age=86400');
		expect(again.headers.get('content-type')).toBe('image/png');

		// Another secret gives another key.
		env.AUTH_SECRET = 'another-secret';
		await call(cache);
		expect(cache.put).toHaveBeenCalledTimes(2);
		expect(String(cache.put.mock.calls[1][0])).not.toBe(String(keptUnder));
	});

	it('keeps nothing when the server has no secret to sign the key with', async () => {
		env.AUTH_SECRET = undefined;
		const cache = edgeCache();
		const response = await call(cache);
		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('private, max-age=86400');
		expect(cache.match).not.toHaveBeenCalled();
		expect(cache.put).not.toHaveBeenCalled();
	});

	it('hands out no kept image once the profile is private', async () => {
		const cache = edgeCache();
		await call(cache);
		accounts.loadCharacterAccount.mockResolvedValue(null);
		cache.match.mockClear();
		await expect(call(cache)).rejects.toMatchObject({ status: 302, location: CARD });
		expect(cache.match).not.toHaveBeenCalled();
	});

	it('checks whether the name can be drawn only when nothing is kept', async () => {
		const cache = edgeCache();
		await call(cache);
		expect(card.canRenderName).toHaveBeenCalledTimes(1);
		await call(cache);
		expect(card.canRenderName).toHaveBeenCalledTimes(1);

		card.canRenderName.mockReturnValueOnce(false);
		await expect(call()).rejects.toMatchObject({ status: 302, location: CARD });
	});

	it('answers 404 for an address that is no character', async () => {
		await expect(call(undefined, 'xx')).rejects.toMatchObject({ status: 404 });
	});
});
