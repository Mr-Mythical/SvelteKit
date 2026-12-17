import { beforeEach, describe, expect, it, vi } from 'vitest';

const armory = vi.hoisted(() => ({
	ARMORY_REGIONS: new Set(['us', 'eu', 'kr', 'tw']),
	fetchArmoryProfile: vi.fn()
}));
const snapshots = vi.hoisted(() => ({ isCharacterHidden: vi.fn() }));
const roster = vi.hoisted(() => ({ getStoredCharacters: vi.fn() }));
const db = vi.hoisted(() => ({ connection: 'one' }));

vi.mock('$lib/server/armory', () => armory);
vi.mock('$lib/db/characterSnapshots', () => snapshots);
vi.mock('$lib/data/myWow/userCharacters', () => roster);
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => db }));
vi.mock('$lib/server/characterProfile', () => ({
	characterKeyFrom: (region: string, realm: string, name: string) =>
		realm ? { region, realm: realm.toLowerCase(), name: name.toLowerCase() } : null
}));
vi.mock('$lib/server/logger', () => ({
	handleApiError: (_scope: string, _error: unknown, message: string, status: number) =>
		Response.json({ error: message }, { status })
}));
vi.mock('$lib/server/characterViewer', () => ({
	ownsCharacter: (
		stored: { region: string; realmSlug: string; characterName: string }[],
		key: { region: string; realm: string; name: string }
	) =>
		stored.some(
			(c) =>
				c.region === key.region &&
				c.realmSlug === key.realm &&
				c.characterName.toLowerCase() === key.name
		)
}));

import { GET } from '../+server';

type Event = Parameters<typeof GET>[0];

const PROFILE = { name: 'Testchar', realm: 'Test Realm', equipment: [] };
const OWNED = [{ region: 'eu', realmSlug: 'test-realm', characterName: 'Testchar' }];

function call(
	userId: string | null = null,
	query = 'region=eu&realm=test-realm&name=Testchar',
	userAgent = 'Mozilla/5.0 Firefox/120.0'
) {
	const auth = vi.fn(async () => (userId ? { user: { id: userId } } : null));
	const url = new URL(`https://example.test/api/gearing/character?${query}`);
	const request = new Request(url, { headers: { 'user-agent': userAgent } });
	const response = GET({ url, request, locals: { auth } } as unknown as Event) as Promise<Response>;
	return { response, auth };
}

beforeEach(() => {
	vi.clearAllMocks();
	snapshots.isCharacterHidden.mockResolvedValue(false);
	roster.getStoredCharacters.mockResolvedValue([]);
	armory.fetchArmoryProfile.mockResolvedValue(PROFILE);
});

describe('GET /api/gearing/character', () => {
	it('answers 403 to crawlers and scripts without asking Battle.net', async () => {
		const { response } = call(null, undefined, 'python-requests/2.31');
		expect((await response).status).toBe(403);
		expect(armory.fetchArmoryProfile).not.toHaveBeenCalled();
	});

	it('returns the gear of a character that is not hidden, without reading the session', async () => {
		const { response, auth } = call();
		const res = await response;
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual(PROFILE);
		expect(snapshots.isCharacterHidden).toHaveBeenCalledWith(
			{ region: 'eu', realm: 'test-realm', name: 'testchar' },
			db
		);
		expect(auth).not.toHaveBeenCalled();
	});

	it('answers 404 for a hidden character to a visitor who is signed out', async () => {
		snapshots.isCharacterHidden.mockResolvedValue(true);
		const res = await call().response;
		expect(res.status).toBe(404);
		expect(await res.json()).toEqual({ error: 'Character not found' });
		// No Battle.net calls are spent on a character that is not shown.
		expect(armory.fetchArmoryProfile).not.toHaveBeenCalled();
	});

	it('answers 404 for a hidden character to a signed-in visitor who does not own it', async () => {
		snapshots.isCharacterHidden.mockResolvedValue(true);
		roster.getStoredCharacters.mockResolvedValue([
			{ region: 'eu', realmSlug: 'test-realm', characterName: 'Otherchar' }
		]);
		const res = await call('user-2').response;
		expect(res.status).toBe(404);
		expect(roster.getStoredCharacters).toHaveBeenCalledWith('user-2', db);
		expect(armory.fetchArmoryProfile).not.toHaveBeenCalled();
	});

	it("returns a hidden character's gear to its owner", async () => {
		snapshots.isCharacterHidden.mockResolvedValue(true);
		roster.getStoredCharacters.mockResolvedValue(OWNED);
		const res = await call('user-1').response;
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual(PROFILE);
	});

	it('fails closed when the hidden check cannot be made', async () => {
		snapshots.isCharacterHidden.mockRejectedValue(new Error('database down'));
		const res = await call().response;
		expect(res.status).toBe(503);
		expect(armory.fetchArmoryProfile).not.toHaveBeenCalled();
	});

	it('answers 404 when Battle.net has no such character', async () => {
		armory.fetchArmoryProfile.mockResolvedValue(null);
		const res = await call().response;
		expect(res.status).toBe(404);
	});

	it('rejects a request with a missing parameter or an unknown region', async () => {
		expect((await call(null, 'region=eu&name=Testchar').response).status).toBe(400);
		expect((await call(null, 'region=cn&realm=test-realm&name=Testchar').response).status).toBe(
			400
		);
		expect(snapshots.isCharacterHidden).not.toHaveBeenCalled();
	});
});
