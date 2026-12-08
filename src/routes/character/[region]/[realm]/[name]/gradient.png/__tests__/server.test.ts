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

vi.mock('$lib/server/characterProfile', () => profileData);
vi.mock('$lib/db/characterSnapshots', () => snapshots);
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => db }));
vi.mock('$lib/server/publicProfile', () => accounts);
vi.mock('$lib/server/raiderioSeason', () => season);
vi.mock('$lib/db/playerCollection', () => known);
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

function call(cache?: ReturnType<typeof edgeCache>, region = 'eu') {
	const url = new URL(
		`https://mrmythical.com/character/${region}/tarren-mill/thrall/gradient.png?v=abc`
	);
	const platform = cache
		? { caches: { default: cache }, context: { waitUntil: vi.fn() } }
		: undefined;
	return GET({
		params: { region, realm: 'tarren-mill', name: 'Thrall' },
		url,
		platform
	} as unknown as Event) as Promise<Response>;
}

const bytes = async (response: Response) => new Uint8Array(await response.arrayBuffer());

beforeEach(() => {
	vi.clearAllMocks();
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

	it('answers 404 for an address that is no character', async () => {
		await expect(call(undefined, 'xx')).rejects.toMatchObject({ status: 404 });
	});
});
