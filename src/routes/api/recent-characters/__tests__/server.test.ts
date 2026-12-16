import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	getUserRecents: vi.fn(),
	addUserRecent: vi.fn()
}));
vi.mock('$lib/db/userRecents.js', () => ({
	getUserRecents: mocks.getUserRecents,
	addUserRecent: mocks.addUserRecent
}));
const token = vi.hoisted(() => {
	const state = { current: 'token' };
	return Object.assign(
		vi.fn(async () => state.current),
		{
			state,
			invalidate: vi.fn(() => {
				state.current = 'new-token';
			})
		}
	);
});
vi.mock('$lib/auth/blizzardTokenCache', () => ({ getOrRefreshBlizzardAccessToken: token }));
vi.mock('$lib/server/logger', () => ({
	logServerWarn: vi.fn(),
	handleApiError: () =>
		new Response(JSON.stringify({ error: 'Internal Server Error.' }), { status: 500 })
}));

import { GET, POST } from '../+server';

type PostEvent = Parameters<typeof POST>[0];
type GetEvent = Parameters<typeof GET>[0];

const locals = { getSession: async () => ({ user: { id: 'user-1' } }) };

function post(body: unknown): Promise<Response> {
	const request = new Request('http://localhost/api/recent-characters', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body)
	});
	return POST({ request, locals } as unknown as PostEvent) as Promise<Response>;
}

const fetchMock = vi.fn();

beforeEach(() => {
	vi.clearAllMocks();
	token.state.current = 'token';
	vi.stubGlobal('fetch', fetchMock);
	fetchMock.mockResolvedValue(Response.json({ level: 90, character_class: { name: 'Mage' } }));
	mocks.addUserRecent.mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllGlobals());

describe('POST /api/recent-characters', () => {
	it('saves an endgame character under its realm slug', async () => {
		const response = await post({ characterName: 'Testchar', realm: 'Tarren Mill', region: 'EU' });
		expect(response.status).toBe(200);
		expect(String(fetchMock.mock.calls[0][0])).toContain(
			'https://eu.api.blizzard.com/profile/wow/character/tarren-mill/testchar?'
		);
		expect(mocks.addUserRecent).toHaveBeenCalledWith(
			'user-1',
			'character',
			'eu::tarren-mill::testchar',
			{ characterName: 'Testchar', realm: 'tarren-mill', region: 'eu', className: 'Mage' },
			'Testchar',
			'tarren-mill - eu',
			expect.objectContaining({ class: 'Mage', level: 90 })
		);
	});

	it('stores every spelling of a realm as one character', async () => {
		for (const realm of ['tarren-mill', 'Tarren Mill', 'tarrenmill']) {
			await post({ characterName: 'Testchar', realm, region: 'eu' });
		}
		const identities = mocks.addUserRecent.mock.calls.map((call) => call[2]);
		expect(new Set(identities)).toEqual(new Set(['eu::tarren-mill::testchar']));
	});

	it('gets a new app token and checks once more when Battle.net answers 401', async () => {
		fetchMock.mockImplementation(async (_url: string, init: RequestInit) =>
			(init.headers as Record<string, string>).Authorization === 'Bearer new-token'
				? Response.json({ level: 90, character_class: { name: 'Mage' } })
				: new Response('', { status: 401 })
		);
		const response = await post({ characterName: 'Testchar', realm: 'tarren-mill', region: 'eu' });
		expect(response.status).toBe(200);
		expect(token.invalidate).toHaveBeenCalledTimes(1);
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(mocks.addUserRecent).toHaveBeenCalled();
	});

	it('refuses a region outside us/eu/kr/tw before calling Battle.net', async () => {
		for (const region of ['xx', 'foo.bar', 'eu.evil']) {
			const response = await post({ characterName: 'Testchar', realm: 'tarren-mill', region });
			expect(response.status, region).toBe(400);
		}
		expect(fetchMock).not.toHaveBeenCalled();
		expect(mocks.addUserRecent).not.toHaveBeenCalled();
	});

	it('refuses a realm that cannot be a slug', async () => {
		const response = await post({ characterName: 'Testchar', realm: 'a/b', region: 'eu' });
		expect(response.status).toBe(400);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('answers 404 for a character Battle.net does not know, so the browser keeps nothing', async () => {
		fetchMock.mockResolvedValue(new Response('{}', { status: 404 }));
		const response = await post({ characterName: 'Typo', realm: 'tarren-mill', region: 'eu' });
		expect(response.status).toBe(404);
		expect(await response.json()).toEqual({ error: 'No character by that name on that realm' });
		expect(mocks.addUserRecent).not.toHaveBeenCalled();
	});

	it('answers 422 below the level limit', async () => {
		fetchMock.mockResolvedValue(Response.json({ level: 20 }));
		const response = await post({ characterName: 'Testalt', realm: 'tarren-mill', region: 'eu' });
		expect(response.status).toBe(422);
		expect(mocks.addUserRecent).not.toHaveBeenCalled();
	});

	it('answers 502 only when Battle.net itself fails', async () => {
		fetchMock.mockResolvedValueOnce(new Response('', { status: 503 }));
		expect(
			(await post({ characterName: 'Testchar', realm: 'tarren-mill', region: 'eu' })).status
		).toBe(502);
		fetchMock.mockRejectedValueOnce(new TypeError('network down'));
		expect(
			(await post({ characterName: 'Testchar', realm: 'tarren-mill', region: 'eu' })).status
		).toBe(502);
		expect(mocks.addUserRecent).not.toHaveBeenCalled();
	});
});

describe('GET /api/recent-characters', () => {
	it('folds rows saved before realms were slugged into one entry', async () => {
		const row = (realm: string) => ({
			entityData: { region: 'eu', realm, characterName: 'Testchar', className: 'Mage' }
		});
		mocks.getUserRecents.mockResolvedValue([row('tarren-mill'), row('tarren mill')]);
		const response = (await GET({ locals } as unknown as GetEvent)) as Response;
		expect(await response.json()).toEqual([
			{ region: 'eu', realm: 'tarren-mill', characterName: 'Testchar', className: 'Mage' }
		]);
	});
});
