import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ refreshAccountScores: vi.fn() }));
vi.mock('$lib/server/accountScores', () => mocks);
vi.spyOn(console, 'error').mockImplementation(() => {});

import { POST } from '../+server';

type Event = Parameters<typeof POST>[0];

function call(body: unknown): Promise<Response> {
	const request = new Request('http://localhost/api/account/scores', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body)
	});
	const locals = { getSession: async () => ({ user: { id: 'user-1' } }) };
	return POST({ request, locals } as unknown as Event) as Promise<Response>;
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.refreshAccountScores.mockResolvedValue({ updated: 2, failed: 1, remaining: 0 });
});

describe('POST /api/account/scores', () => {
	it('looks up the next batch and says whether the player asked', async () => {
		const response = await call({ asked: true });
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ updated: 2, failed: 1, remaining: 0 });
		expect(mocks.refreshAccountScores).toHaveBeenCalledWith('user-1', { asked: true });
	});

	it('does not blame Battle.net for a database failure', async () => {
		// Battle.net failures are counted in `failed`; what throws is the database.
		mocks.refreshAccountScores.mockRejectedValue(new Error('connection refused'));
		const response = await call({});
		expect(response.status).toBe(503);
		const { error } = await response.json();
		expect(error).toBe('Could not refresh your scores. Try again shortly.');
		expect(error).not.toMatch(/Battle\.net/);
	});
});
