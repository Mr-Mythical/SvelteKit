import { beforeEach, describe, expect, it, vi } from 'vitest';

const teamMembers = vi.hoisted(() => ({ loadTeamMembers: vi.fn(), hiddenTeamKeys: vi.fn() }));
vi.mock('$lib/server/teamMembers', () => teamMembers);
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => ({}) }));
vi.mock('$lib/server/privateEnv', () => ({ env: { AUTH_SECRET: 'test-secret' } }));

import { GET } from '../+server';

type Event = Parameters<typeof GET>[0];

/** A Map-backed stand-in for Cloudflare's cache, with the waitUntil promises kept. */
function edge() {
	const store = new Map<string, Response>();
	const pending: Promise<unknown>[] = [];
	const cache = {
		match: vi.fn(async (key: string) => store.get(key)?.clone()),
		put: vi.fn(async (key: string, response: Response) => {
			store.set(key, response);
		})
	};
	const platform = {
		caches: { default: cache },
		ctx: { waitUntil: (promise: Promise<unknown>) => pending.push(promise) }
	};
	return { store, cache, platform, settle: () => Promise.all(pending) };
}

function call(
	query: string,
	platform?: unknown,
	userAgent = 'Mozilla/5.0 Firefox/120.0'
): Promise<Response> {
	const url = new URL(`http://localhost/api/team-plan?${query}`);
	const request = new Request(url, { headers: { 'user-agent': userAgent } });
	return GET({ url, request, platform } as unknown as Event) as Promise<Response>;
}

beforeEach(() => {
	vi.clearAllMocks();
	teamMembers.hiddenTeamKeys.mockResolvedValue(new Set());
});

describe('GET /api/team-plan', () => {
	it('tells the browser to keep a full answer for five minutes, privately', async () => {
		teamMembers.loadTeamMembers.mockResolvedValue({ members: [], missing: [], failed: [] });
		const response = await call('m=eu:tarren-mill:testchar');
		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('private, max-age=300');
	});

	it('keeps a characters-not-found answer, which a retry would not change', async () => {
		teamMembers.loadTeamMembers.mockResolvedValue({
			members: [],
			missing: ['eu:tarren-mill:testchar'],
			failed: []
		});
		const response = await call('m=eu:tarren-mill:testchar');
		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('private, max-age=300');
	});

	it('keeps nothing when a lookup failed, so Retry asks again', async () => {
		teamMembers.loadTeamMembers.mockResolvedValue({
			members: [],
			missing: ['eu:tarren-mill:testchar'],
			failed: ['eu:tarren-mill:testchar']
		});
		const { cache, platform, settle } = edge();
		const response = await call('m=eu:tarren-mill:testchar', platform);
		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect((await response.json()).failed).toEqual(['eu:tarren-mill:testchar']);
		await settle();
		expect(cache.put).not.toHaveBeenCalled();
	});

	it('keeps a full answer under a key of its own and serves the same team from it', async () => {
		const team = { members: [], missing: [], failed: [] };
		teamMembers.loadTeamMembers.mockResolvedValue(team);
		const { store, platform, settle } = edge();

		await call('m=eu:tarren-mill:testchar', platform);
		await settle();
		expect(store.size).toBe(1);
		const [key] = store.keys();
		// Never the request's own address, which the adapter's worker would answer before the route.
		expect(key).not.toBe('http://localhost/api/team-plan?m=eu:tarren-mill:testchar');
		expect(key).toMatch(/^http:\/\/localhost\/api\/team-plan\?kept=[0-9a-f]{32}$/);
		expect(store.get(key)?.headers.get('cache-control')).toBe('public, max-age=300');

		const again = await call('m=eu:tarren-mill:testchar', platform);
		expect(await again.json()).toEqual(team);
		expect(again.headers.get('cache-control')).toBe('private, max-age=300');
		expect(teamMembers.loadTeamMembers).toHaveBeenCalledTimes(1);
		// The hidden check still ran for the kept answer.
		expect(teamMembers.hiddenTeamKeys).toHaveBeenCalledTimes(2);
	});

	it('does not serve a kept answer once a member is hidden', async () => {
		teamMembers.loadTeamMembers.mockResolvedValue({ members: [], missing: [], failed: [] });
		const { store, platform, settle } = edge();
		await call('m=eu:tarren-mill:testchar', platform);
		await settle();

		teamMembers.hiddenTeamKeys.mockResolvedValue(new Set(['eu:tarren-mill:testchar']));
		await call('m=eu:tarren-mill:testchar', platform);
		await settle();
		expect(teamMembers.loadTeamMembers).toHaveBeenCalledTimes(2);
		expect(teamMembers.loadTeamMembers).toHaveBeenLastCalledWith(
			[{ region: 'eu', realm: 'tarren-mill', name: 'testchar' }],
			expect.objectContaining({ hidden: new Set(['eu:tarren-mill:testchar']) })
		);
		expect(store.size).toBe(2);
	});

	it('keeps nothing and lets loadTeamMembers report the failure when the hidden check fails', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		teamMembers.hiddenTeamKeys.mockRejectedValue(new Error('database down'));
		teamMembers.loadTeamMembers.mockResolvedValue({
			members: [],
			missing: ['eu:tarren-mill:testchar'],
			failed: ['eu:tarren-mill:testchar']
		});
		const { cache, platform } = edge();
		const response = await call('m=eu:tarren-mill:testchar', platform);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(cache.match).not.toHaveBeenCalled();
		expect(teamMembers.loadTeamMembers.mock.calls[0][1]).not.toHaveProperty('hidden');
		error.mockRestore();
	});

	it('answers 403 to crawlers and scripts without looking anyone up', async () => {
		const response = await call('m=eu:tarren-mill:testchar', undefined, 'Googlebot/2.1');
		expect(response.status).toBe(403);
		expect(teamMembers.hiddenTeamKeys).not.toHaveBeenCalled();
		expect(teamMembers.loadTeamMembers).not.toHaveBeenCalled();
	});

	it('looks each character up once', async () => {
		teamMembers.loadTeamMembers.mockResolvedValue({ members: [], missing: [], failed: [] });
		await call('m=eu:tarren-mill:testchar&m=EU:Tarren-Mill:Testchar');
		expect(teamMembers.loadTeamMembers).toHaveBeenCalledWith(
			[{ region: 'eu', realm: 'tarren-mill', name: 'testchar' }],
			expect.anything()
		);
	});

	it('refuses a request with no characters, too many or a bad one', async () => {
		expect((await call('')).status).toBe(400);
		const six = Array.from({ length: 6 }, (_, i) => `m=eu:tarren-mill:test${'abcdef'[i]}`);
		expect((await call(six.join('&'))).status).toBe(400);
		expect((await call('m=nowhere')).status).toBe(400);
		expect(teamMembers.loadTeamMembers).not.toHaveBeenCalled();
	});
});
