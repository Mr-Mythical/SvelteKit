import { beforeEach, describe, expect, it, vi } from 'vitest';

const profiles = vi.hoisted(() => ({ refreshProfileScores: vi.fn() }));
vi.mock('$lib/server/publicProfile', () => profiles);
vi.mock('$lib/server/logger', () => ({ logServerError: vi.fn() }));

import { POST } from '../+server';

type Event = Parameters<typeof POST>[0];

const BROWSER =
	'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';

function call(
	body: unknown,
	opts: { userId?: string | null; userAgent?: string | null } = {}
): Promise<Response> {
	const headers: Record<string, string> = { 'content-type': 'application/json' };
	const agent = opts.userAgent === undefined ? BROWSER : opts.userAgent;
	if (agent) headers['user-agent'] = agent;
	const request = new Request('http://localhost/api/profile/refresh', {
		method: 'POST',
		headers,
		body: typeof body === 'string' ? body : JSON.stringify(body)
	});
	const locals = {
		getSession: async () => (opts.userId ? { user: { id: opts.userId } } : null)
	};
	return POST({ request, locals } as unknown as Event) as Promise<Response>;
}

beforeEach(() => {
	vi.clearAllMocks();
	profiles.refreshProfileScores.mockResolvedValue({ updated: 2, failed: 0, remaining: 3 });
});

describe('POST /api/profile/refresh', () => {
	it('looks up a batch for a visitor of a public profile', async () => {
		const response = await call({ battletag: 'Thrall#1234' });
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ updated: 2, failed: 0, remaining: 3 });
		expect(profiles.refreshProfileScores).toHaveBeenCalledWith('Thrall#1234', null);
	});

	it('passes on who is asking, so an owner can refresh a private profile', async () => {
		await call({ battletag: 'Thrall#1234' }, { userId: 'u1' });
		expect(profiles.refreshProfileScores).toHaveBeenCalledWith('Thrall#1234', 'u1');
	});

	it('takes the BattleTag as the address writes it too', async () => {
		await call({ battletag: 'Thrall-1234' });
		expect(profiles.refreshProfileScores).toHaveBeenCalledWith('Thrall#1234', null);
	});

	it('answers 404 for a private or unknown profile', async () => {
		profiles.refreshProfileScores.mockResolvedValue(null);
		expect((await call({ battletag: 'Thrall#1234' })).status).toBe(404);
	});

	it('refuses text that is not a BattleTag', async () => {
		for (const body of [{}, { battletag: 42 }, { battletag: 'Thrall' }, { battletag: '' }, 'x']) {
			expect((await call(body)).status, JSON.stringify(body)).toBe(400);
		}
		expect((await call({ battletag: `${'a'.repeat(200)}#1234` })).status).toBe(400);
		expect(profiles.refreshProfileScores).not.toHaveBeenCalled();
	});

	it('does not spend Battle.net lookups on crawlers', async () => {
		const bot = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
		expect((await call({ battletag: 'Thrall#1234' }, { userAgent: bot })).status).toBe(403);
		expect(profiles.refreshProfileScores).not.toHaveBeenCalled();
	});

	it('answers 503 when Battle.net does not answer', async () => {
		profiles.refreshProfileScores.mockRejectedValue(new Error('timeout'));
		expect((await call({ battletag: 'Thrall#1234' })).status).toBe(503);
	});
});
