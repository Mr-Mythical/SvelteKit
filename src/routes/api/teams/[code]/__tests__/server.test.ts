import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ updateSavedTeam: vi.fn(), deleteSavedTeam: vi.fn() }));
vi.mock('$lib/db/savedTeams', () => mocks);
vi.mock('$lib/server/logger', () => ({
	handleApiError: () =>
		new Response(JSON.stringify({ error: 'Internal Server Error.' }), { status: 500 })
}));

import { PATCH } from '../+server';

type Event = Parameters<typeof PATCH>[0];

function patch(body: string): Promise<Response> {
	const request = new Request('http://localhost/api/teams/abc123', {
		method: 'PATCH',
		headers: { 'content-type': 'application/json' },
		body
	});
	const locals = { getSession: async () => ({ user: { id: 'user-1' } }) };
	return PATCH({
		request,
		locals,
		params: { code: 'abc123' }
	} as unknown as Event) as Promise<Response>;
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.updateSavedTeam.mockResolvedValue(true);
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
});
