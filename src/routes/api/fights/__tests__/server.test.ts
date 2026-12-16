import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ executeWclQuery: vi.fn() }));
vi.mock('$lib/auth/tokenCache', () => ({ getOrRefreshAccessToken: vi.fn(async () => 'token') }));
vi.mock('$lib/server/wclGraphQL', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/wclGraphQL')>()),
	executeWclQuery: mocks.executeWclQuery
}));
vi.mock('$lib/server/logger', () => ({
	logServerError: vi.fn(),
	logServerWarn: vi.fn(),
	handleApiError: () =>
		new Response(JSON.stringify({ error: 'Internal Server Error.' }), { status: 500 })
}));

import { POST } from '../+server';
import { WclQueryError } from '$lib/server/wclGraphQL';

type Event = Parameters<typeof POST>[0];

const BROWSER =
	'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const CODE = 'AbCdEf1234567890';

function fakeCache() {
	const store = new Map<string, Response>();
	return {
		store,
		match: vi.fn(async (key: string) => store.get(key)?.clone()),
		put: vi.fn(async (key: string, response: Response) => {
			store.set(key, response);
		})
	};
}

function call(
	body: unknown,
	opts: { userAgent?: string | null; cache?: ReturnType<typeof fakeCache> } = {}
): Promise<Response> {
	const headers: Record<string, string> = { 'content-type': 'application/json' };
	const agent = opts.userAgent === undefined ? BROWSER : opts.userAgent;
	if (agent) headers['user-agent'] = agent;
	const request = new Request('http://localhost/api/fights', {
		method: 'POST',
		headers,
		body: JSON.stringify(body)
	});
	const platform = opts.cache
		? { caches: { default: opts.cache }, context: { waitUntil: () => {} } }
		: undefined;
	return POST({ request, platform } as unknown as Event) as Promise<Response>;
}

const REPORT = {
	title: 'Raid night',
	owner: { name: 'Exampleowner' },
	guild: { name: 'Example Guild' },
	fights: [{ id: 1, name: 'Boss', difficulty: 4 }]
};

beforeEach(() => {
	vi.clearAllMocks();
	mocks.executeWclQuery.mockResolvedValue({ reportData: { report: REPORT } });
});

describe('POST /api/fights', () => {
	it("answers the report's fights", async () => {
		const response = await call({ code: CODE });
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual(REPORT);
	});

	it('answers 404, not 500, for a report Warcraft Logs does not return', async () => {
		mocks.executeWclQuery.mockResolvedValue({ reportData: { report: null } });
		const response = await call({ code: CODE });
		expect(response.status).toBe(404);
		expect(await response.json()).toEqual({ error: 'Report not found or private.' });
	});

	it('answers 404 when Warcraft Logs says the report does not exist or is private', async () => {
		mocks.executeWclQuery.mockRejectedValue(
			new WclQueryError('WCL returned GraphQL errors', 'graphql', [
				{ message: 'This report does not exist or is private.' }
			])
		);
		expect((await call({ code: CODE })).status).toBe(404);
	});

	it('answers 502 for other Warcraft Logs failures', async () => {
		mocks.executeWclQuery.mockRejectedValue(
			new WclQueryError('WCL HTTP 500', 'http', 'Server Error', 500)
		);
		expect((await call({ code: CODE })).status).toBe(502);
	});

	it('refuses a malformed code without asking Warcraft Logs', async () => {
		for (const body of [{}, { code: '' }, { code: 'abc/../x' }, { code: 42 }]) {
			expect((await call(body)).status, JSON.stringify(body)).toBe(400);
		}
		expect(mocks.executeWclQuery).not.toHaveBeenCalled();
	});

	it('does not spend Warcraft Logs points on crawlers and scripts', async () => {
		expect((await call({ code: CODE }, { userAgent: 'python-requests/2.31' })).status).toBe(403);
		expect((await call({ code: CODE }, { userAgent: null })).status).toBe(403);
		expect(mocks.executeWclQuery).not.toHaveBeenCalled();
	});

	it('answers the same report again from the edge cache', async () => {
		const cache = fakeCache();
		const first = await call({ code: CODE }, { cache });
		expect(first.headers.get('cache-control')).toBeNull();
		const second = await call({ code: CODE }, { cache });
		expect(second.status).toBe(200);
		expect(await second.json()).toEqual(REPORT);
		// The cache's lifetime stays in the cache, not in the browser.
		expect(second.headers.get('cache-control')).toBeNull();
		expect(mocks.executeWclQuery).toHaveBeenCalledTimes(1);
	});

	it('does not keep a missing report', async () => {
		const cache = fakeCache();
		mocks.executeWclQuery.mockResolvedValue({ reportData: { report: null } });
		await call({ code: CODE }, { cache });
		expect(cache.put).not.toHaveBeenCalled();
	});
});
