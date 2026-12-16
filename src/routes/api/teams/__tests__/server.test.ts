import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createSavedTeam: vi.fn(), listSavedTeams: vi.fn() }));
vi.mock('$lib/db/savedTeams', () => mocks);
vi.mock('$lib/server/logger', () => ({
	handleApiError: () =>
		new Response(JSON.stringify({ error: 'Internal Server Error.' }), { status: 500 })
}));

import { GET, POST } from '../+server';

type PostEvent = Parameters<typeof POST>[0];
type GetEvent = Parameters<typeof GET>[0];

const signedIn = { getSession: async () => ({ user: { id: 'user-1' } }) };
const signedOut = { getSession: async () => null };

function post(body: string, locals: object = signedIn): Promise<Response> {
	const request = new Request('http://localhost/api/teams', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body
	});
	return POST({ request, locals } as unknown as PostEvent) as Promise<Response>;
}

const team = {
	code: 'abc234',
	name: 'Weekday keys',
	members: ['eu:tarren-mill:ondra', 'eu:tarren-mill:vesh'],
	level: 12
};

beforeEach(() => {
	vi.clearAllMocks();
	mocks.createSavedTeam.mockResolvedValue(team);
	mocks.listSavedTeams.mockResolvedValue([team]);
});

describe('POST /api/teams', () => {
	it('saves a team and answers 201 with its short link', async () => {
		const response = await post(
			JSON.stringify({ name: ' Weekday  keys ', members: team.members, level: 12 })
		);
		expect(response.status).toBe(201);
		expect(await response.json()).toMatchObject({ code: 'abc234', path: expect.any(String) });
		expect(mocks.createSavedTeam).toHaveBeenCalledWith('user-1', {
			name: 'Weekday keys',
			members: team.members,
			level: 12
		});
	});

	it('answers 401 for a visitor who is not signed in, before reading the body', async () => {
		const response = await post('not json', signedOut);
		expect(response.status).toBe(401);
		expect(mocks.createSavedTeam).not.toHaveBeenCalled();
	});

	it('answers 400 for a missing name, no members or a bad level', async () => {
		const cases = [
			{ body: 'not json', error: /name/ },
			{ body: JSON.stringify({ name: '', members: team.members }), error: /name/ },
			{ body: JSON.stringify({ name: 'Keys', members: [] }), error: /one to five/ },
			{ body: JSON.stringify({ name: 'Keys', members: ['nonsense'] }), error: /one to five/ },
			{ body: JSON.stringify({ name: 'Keys', members: team.members, level: 1.5 }), error: /level/ }
		];
		for (const { body, error } of cases) {
			const response = await post(body);
			expect(response.status, body).toBe(400);
			expect((await response.json()).error, body).toMatch(error);
		}
		expect(mocks.createSavedTeam).not.toHaveBeenCalled();
	});

	it('answers 409 when the account already has the most teams it may save', async () => {
		mocks.createSavedTeam.mockResolvedValue('limit-reached');
		const response = await post(JSON.stringify({ name: 'Keys', members: team.members }));
		expect(response.status).toBe(409);
	});

	it('answers 500 with a fixed message when the save fails', async () => {
		mocks.createSavedTeam.mockRejectedValue(new Error('db down'));
		const response = await post(JSON.stringify({ name: 'Keys', members: team.members }));
		expect(response.status).toBe(500);
		expect(await response.json()).toEqual({ error: 'Internal Server Error.' });
	});
});

describe('GET /api/teams', () => {
	it('lists only the signed-in account’s teams', async () => {
		const response = (await GET({ locals: signedIn } as unknown as GetEvent)) as Response;
		expect(response.status).toBe(200);
		expect(mocks.listSavedTeams).toHaveBeenCalledWith('user-1');
		expect((await response.json()).teams).toHaveLength(1);
	});

	it('answers 401 for a visitor who is not signed in', async () => {
		const response = (await GET({ locals: signedOut } as unknown as GetEvent)) as Response;
		expect(response.status).toBe(401);
		expect(mocks.listSavedTeams).not.toHaveBeenCalled();
	});
});
