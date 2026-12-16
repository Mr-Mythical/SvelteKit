import { beforeEach, describe, expect, it, vi } from 'vitest';

const roster = vi.hoisted(() => ({ getMyWowRoster: vi.fn() }));
vi.mock('$lib/data/myWowRoster', () => roster);
// The real logger, quietened, so the test sees what the route logs.
const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

import { GET } from '../+server';

type Event = Parameters<typeof GET>[0];

function call(query = '', userId: string | null = 'user-1'): Promise<Response> {
	const url = new URL(`http://localhost/api/my-wow-characters${query}`);
	const locals = { getSession: async () => (userId ? { user: { id: userId } } : null) };
	return GET({ url, locals } as unknown as Event) as Promise<Response>;
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe('GET /api/my-wow-characters', () => {
	it('answers 401 without a session', async () => {
		expect((await call('', null)).status).toBe(401);
		expect(roster.getMyWowRoster).not.toHaveBeenCalled();
	});

	it('returns the roster, asking for a refresh only with ?refresh=1', async () => {
		roster.getMyWowRoster.mockResolvedValue({ characters: [] });
		const response = await call('?refresh=1');
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ characters: [] });
		expect(roster.getMyWowRoster).toHaveBeenCalledWith('user-1', { refresh: true });

		await call();
		expect(roster.getMyWowRoster).toHaveBeenLastCalledWith('user-1', { refresh: false });
	});

	it('logs a database failure and answers in the API error shape', async () => {
		roster.getMyWowRoster.mockRejectedValue(new Error('connection refused at db.internal'));
		const response = await call();
		expect(response.status).toBe(500);
		expect(await response.json()).toEqual({ error: 'Could not load your characters.' });
		expect(consoleError).toHaveBeenCalled();
		expect(JSON.stringify(consoleError.mock.calls)).toContain('api/my-wow-characters');
	});
});
