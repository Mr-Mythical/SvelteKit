import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ updateSavedTeam: vi.fn(), deleteSavedTeam: vi.fn() }));
const signedIn = { getSession: async () => ({ user: { id: 'user-1' } }) };
const signedOut = { getSession: async () => null };
vi.mock('$lib/db/savedTeams', () => mocks);
vi.mock('$lib/server/logger', () => ({
	handleApiError: () =>
		new Response(JSON.stringify({ error: 'Internal Server Error.' }), { status: 500 })
}));

import { DELETE, PATCH } from '../+server';

type Event = Parameters<typeof PATCH>[0];

function patch(body: string, locals: object = signedIn): Promise<Response> {
	const request = new Request('http://localhost/api/teams/abc123', {
		method: 'PATCH',
		headers: { 'content-type': 'application/json' },
		body
	});
	return PATCH({
		request,
		locals,
		params: { code: 'abc123' }
	} as unknown as Event) as Promise<Response>;
}

function remove(locals: object = signedIn): Promise<Response> {
	return DELETE({ locals, params: { code: 'abc123' } } as unknown as Event) as Promise<Response>;
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.updateSavedTeam.mockResolvedValue(true);
	mocks.deleteSavedTeam.mockResolvedValue(true);
});

describe('PATCH /api/teams/[code]', () => {
	it('changes the name of an owned team', async () => {
		const response = await patch(JSON.stringify({ name: 'Weekday keys' }));
		expect(response.status).toBe(200);
		expect(mocks.updateSavedTeam).toHaveBeenCalledWith('user-1', 'abc123', {
			name: 'Weekday keys'
		});
	});

	it('answers 400 in the usual shape for a body that is not an object', async () => {
		for (const body of ['"abc"', '42', 'true', '[]', 'null', 'not json']) {
			const response = await patch(body);
			expect(response.status, body).toBe(400);
			expect(await response.json()).toEqual({ error: 'Invalid request body' });
		}
		expect(mocks.updateSavedTeam).not.toHaveBeenCalled();
	});

	it('answers 401 for a visitor who is not signed in, before reading the body', async () => {
		const response = await patch('not json', signedOut);
		expect(response.status).toBe(401);
		expect(mocks.updateSavedTeam).not.toHaveBeenCalled();
	});

	it('answers 400 when the body changes nothing', async () => {
		const response = await patch('{}');
		expect(response.status).toBe(400);
		expect(mocks.updateSavedTeam).not.toHaveBeenCalled();
	});

	it('answers 404 for a team the account does not own, the same as for no team', async () => {
		mocks.updateSavedTeam.mockResolvedValue(false);
		const response = await patch(JSON.stringify({ level: 12 }));
		expect(response.status).toBe(404);
		expect(mocks.updateSavedTeam).toHaveBeenCalledWith('user-1', 'abc123', { level: 12 });
	});

	it('answers 500 with a fixed message when the save fails', async () => {
		mocks.updateSavedTeam.mockRejectedValue(new Error('connection lost'));
		const response = await patch(JSON.stringify({ name: 'Weekday keys' }));
		expect(response.status).toBe(500);
		expect(await response.json()).toEqual({ error: 'Internal Server Error.' });
	});
});

describe('DELETE /api/teams/[code]', () => {
	it('removes an owned team', async () => {
		const response = await remove();
		expect(response.status).toBe(200);
		expect(mocks.deleteSavedTeam).toHaveBeenCalledWith('user-1', 'abc123');
	});

	it('answers 404 for a team the account does not own', async () => {
		mocks.deleteSavedTeam.mockResolvedValue(false);
		expect((await remove()).status).toBe(404);
	});

	it('answers 401 for a visitor who is not signed in', async () => {
		expect((await remove(signedOut)).status).toBe(401);
		expect(mocks.deleteSavedTeam).not.toHaveBeenCalled();
	});
});
