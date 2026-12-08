import { beforeEach, describe, expect, it, vi } from 'vitest';

const profiles = vi.hoisted(() => ({ setProfileVisibility: vi.fn() }));
vi.mock('$lib/server/publicProfile', () => profiles);
vi.mock('$lib/server/logger', () => ({
	handleApiError: vi.fn(() => new Response('{}', { status: 500 }))
}));

import { POST } from '../+server';

type Event = Parameters<typeof POST>[0];

function call(body: unknown, userId: string | null = 'u1') {
	const request = new Request('http://localhost/api/account/profile', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: typeof body === 'string' ? body : JSON.stringify(body)
	});
	const locals = {
		getSession: async () => (userId ? { user: { id: userId } } : null)
	};
	return POST({ request, locals } as unknown as Event);
}

beforeEach(() => {
	vi.clearAllMocks();
	profiles.setProfileVisibility.mockImplementation(async (_user: string, isPublic: boolean) => ({
		path: '/profile/Thrall-1234',
		public: isPublic
	}));
});

describe('POST /api/account/profile', () => {
	it('makes the signed-in account public or private', async () => {
		const shown = await call({ public: true });
		expect(shown.status).toBe(200);
		expect(await shown.json()).toEqual({ path: '/profile/Thrall-1234', public: true });
		expect(profiles.setProfileVisibility).toHaveBeenLastCalledWith('u1', true);

		const hidden = await call({ public: false });
		expect(await hidden.json()).toEqual({ path: '/profile/Thrall-1234', public: false });
		expect(profiles.setProfileVisibility).toHaveBeenLastCalledWith('u1', false);
	});

	it('refuses signed-out callers', async () => {
		expect((await call({ public: true }, null)).status).toBe(401);
		expect(profiles.setProfileVisibility).not.toHaveBeenCalled();
	});

	it('refuses anything but true or false', async () => {
		for (const body of [
			{},
			{ public: 'true' },
			{ public: 1 },
			{ public: null },
			null,
			'not json'
		]) {
			expect((await call(body)).status, JSON.stringify(body)).toBe(400);
		}
		expect(profiles.setProfileVisibility).not.toHaveBeenCalled();
	});

	it('says so when the account has no BattleTag yet', async () => {
		profiles.setProfileVisibility.mockResolvedValue(null);
		const response = await call({ public: true });
		expect(response.status).toBe(409);
		expect((await response.json()).error).toMatch(/BattleTag/);
	});

	it('answers 500 when the choice cannot be saved', async () => {
		profiles.setProfileVisibility.mockRejectedValue(new Error('db down'));
		expect((await call({ public: true })).status).toBe(500);
	});
});
