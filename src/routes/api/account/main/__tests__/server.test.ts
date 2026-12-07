import { beforeEach, describe, expect, it, vi } from 'vitest';

const charactersDb = vi.hoisted(() => ({ getStoredCharacters: vi.fn() }));
const usersDb = vi.hoisted(() => ({ setUserPreference: vi.fn() }));
vi.mock('$lib/data/myWow/userCharacters', () => charactersDb);
vi.mock('$lib/db/users', () => usersDb);
vi.mock('$lib/server/dashboard', () => ({ MAIN_PREFERENCE: 'mainCharacter' }));
vi.mock('$lib/server/logger', () => ({
	handleApiError: vi.fn(() => new Response('{}', { status: 500 }))
}));

import { POST } from '../+server';

type Event = Parameters<typeof POST>[0];

function call(body: unknown, userId: string | null = 'u1') {
	const request = new Request('http://localhost/api/account/main', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body)
	});
	const locals = {
		getSession: async () => (userId ? { user: { id: userId } } : null)
	};
	return POST({ request, locals } as unknown as Event);
}

beforeEach(() => {
	vi.clearAllMocks();
	charactersDb.getStoredCharacters.mockResolvedValue([
		{ region: 'eu', realmSlug: 'tarren-mill', characterName: 'Thrall' }
	]);
	usersDb.setUserPreference.mockResolvedValue(undefined);
});

describe('POST /api/account/main', () => {
	it('saves one of the account characters as the main', async () => {
		const response = await call({ character: 'EU:Tarren-Mill:Thrall' });
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ main: 'eu:tarren-mill:thrall' });
		expect(usersDb.setUserPreference).toHaveBeenCalledWith(
			'u1',
			'mainCharacter',
			'eu:tarren-mill:thrall'
		);
	});

	it('clears the main with null', async () => {
		const response = await call({ character: null });
		expect(response.status).toBe(200);
		expect(usersDb.setUserPreference).toHaveBeenCalledWith('u1', 'mainCharacter', null);
		expect(charactersDb.getStoredCharacters).not.toHaveBeenCalled();
	});

	it('refuses characters that are not on the account', async () => {
		const response = await call({ character: 'eu:draenor:velen' });
		expect(response.status).toBe(400);
		expect(usersDb.setUserPreference).not.toHaveBeenCalled();
	});

	it('refuses malformed keys and signed-out callers', async () => {
		expect((await call({ character: 'not a key' })).status).toBe(400);
		expect((await call({ character: 'eu:tarren-mill:thrall' }, null)).status).toBe(401);
		expect(usersDb.setUserPreference).not.toHaveBeenCalled();
	});
});
