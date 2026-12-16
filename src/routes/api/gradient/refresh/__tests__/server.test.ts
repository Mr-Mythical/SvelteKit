import { beforeEach, describe, expect, it, vi } from 'vitest';

const profiles = vi.hoisted(() => ({ refreshCharacterAccount: vi.fn() }));
vi.mock('$lib/server/publicProfile', () => profiles);
// The real logger, quietened, so the test holds whichever logging helper the route uses.
vi.spyOn(console, 'error').mockImplementation(() => {});
vi.spyOn(console, 'warn').mockImplementation(() => {});
// characterKeyFrom is not mocked: these cases test the endpoint's real rule
// for what names a character (slugs, apostrophes, squashed realm names).

import { POST } from '../+server';

type Event = Parameters<typeof POST>[0];

const BROWSER =
	'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const THRALL = { region: 'eu', realm: 'tarren-mill', name: 'Thrall' };
const KEY = { region: 'eu', realm: 'tarren-mill', name: 'thrall' };

const ACCOUNT = {
	scores: [3250, 2900],
	characters: 3,
	main: { name: 'Thrall', className: 'Shaman', href: '/character/eu/tarren-mill/thrall' },
	isMain: true,
	owner: false,
	public: true,
	due: 0
};

function call(
	body: unknown,
	opts: { userId?: string | null; userAgent?: string | null } = {}
): Promise<Response> {
	const headers: Record<string, string> = { 'content-type': 'application/json' };
	const agent = opts.userAgent === undefined ? BROWSER : opts.userAgent;
	if (agent) headers['user-agent'] = agent;
	const request = new Request('http://localhost/api/gradient/refresh', {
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
	profiles.refreshCharacterAccount.mockResolvedValue({
		updated: 2,
		failed: 0,
		remaining: 3,
		account: ACCOUNT
	});
});

describe('POST /api/gradient/refresh', () => {
	it('looks up a batch for a visitor and answers with the gradient as it is then', async () => {
		const response = await call(THRALL);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			updated: 2,
			failed: 0,
			remaining: 3,
			account: ACCOUNT
		});
		// The lowercase key, and the name as Battle.net spells it for the account lookup.
		expect(profiles.refreshCharacterAccount).toHaveBeenCalledWith(KEY, 'Thrall', {
			viewerId: null
		});
	});

	it('passes on who is asking, so an owner can refresh a private profile', async () => {
		await call(THRALL, { userId: 'u1' });
		expect(profiles.refreshCharacterAccount).toHaveBeenCalledWith(KEY, 'Thrall', {
			viewerId: 'u1'
		});
	});

	it('keeps letters outside ASCII as Battle.net wrote them', async () => {
		await call({ region: 'EU', realm: 'Tarren Mill', name: ' Ünï ' });
		expect(profiles.refreshCharacterAccount).toHaveBeenCalledWith(
			{ region: 'eu', realm: 'tarren-mill', name: 'ünï' },
			'Ünï',
			{ viewerId: null }
		);
	});

	it('answers 404 alike for no account, a hidden page and a private profile', async () => {
		profiles.refreshCharacterAccount.mockResolvedValue(null);
		const response = await call(THRALL);
		expect(response.status).toBe(404);
		expect(await response.json()).toEqual({ error: 'No gradient for this character' });
	});

	it('names the character as Battle.net slugs its realm', async () => {
		await call({ region: 'us', realm: "Mal'Ganis", name: 'Testchar' });
		expect(profiles.refreshCharacterAccount).toHaveBeenLastCalledWith(
			{ region: 'us', realm: 'malganis', name: 'testchar' },
			'Testchar',
			{ viewerId: null }
		);
		// The addons write realms squashed, as the game spells them.
		await call({ region: 'eu', realm: 'tarrenmill', name: 'Testchar' });
		expect(profiles.refreshCharacterAccount).toHaveBeenLastCalledWith(
			{ region: 'eu', realm: 'tarren-mill', name: 'testchar' },
			'Testchar',
			{ viewerId: null }
		);
	});

	it('refuses what does not name a character', async () => {
		for (const body of [
			{},
			null,
			'not json',
			{ region: 'eu', realm: 'tarren-mill' },
			{ region: 'xx', realm: 'tarren-mill', name: 'Thrall' },
			{ region: 'eu', realm: '', name: 'Thrall' },
			{ region: 'eu', realm: 'tarren-mill', name: 42 },
			{ region: 'eu', realm: 'tarren-mill', name: 'a'.repeat(25) },
			{ region: 'eu', realm: '   ', name: 'Thrall' }
		]) {
			expect((await call(body)).status, JSON.stringify(body)).toBe(400);
		}
		expect(profiles.refreshCharacterAccount).not.toHaveBeenCalled();
	});

	it('does not spend Battle.net lookups on crawlers', async () => {
		const bot = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
		expect((await call(THRALL, { userAgent: bot })).status).toBe(403);
		expect(profiles.refreshCharacterAccount).not.toHaveBeenCalled();
	});

	it('answers 503 when Battle.net does not answer', async () => {
		profiles.refreshCharacterAccount.mockRejectedValue(new Error('timeout'));
		expect((await call(THRALL)).status).toBe(503);
	});
});
