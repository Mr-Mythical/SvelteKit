import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getUserRecents: vi.fn(), addUserRecent: vi.fn() }));
vi.mock('$lib/db/userRecents.js', () => mocks);

import { POST } from '../+server';

type Event = Parameters<typeof POST>[0];

function call(urlParams: string): Promise<Response> {
	const request = new Request('http://localhost/api/current-state', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ urlParams })
	});
	const locals = { getSession: async () => ({ user: { id: 'user-1' } }) };
	return POST({ request, locals } as unknown as Event) as Promise<Response>;
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.addUserRecent.mockResolvedValue(undefined);
});

describe('POST /api/current-state', () => {
	it('stores the link under a fixed title, whatever it holds', async () => {
		// A character without realm or region once made "Testchar (null-null)".
		for (const urlParams of ['char=Testchar', 'runs=BV152KR121MR101', 'score=2500', '']) {
			const response = await call(urlParams);
			expect(response.status, urlParams).toBe(200);
			const [, type, entityId, entityData, title, subtitle] = mocks.addUserRecent.mock.lastCall!;
			expect(type).toBe('current_state');
			expect(entityId).toBe('current');
			expect(entityData).toEqual({ urlParams, timestamp: expect.any(Number) });
			expect(title).toBe('Calculator state');
			expect(subtitle).toBeUndefined();
		}
	});
});
