import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
	class WclQueryError extends Error {
		constructor(
			message: string,
			public readonly kind: 'http' | 'graphql',
			public readonly detail?: unknown
		) {
			super(message);
		}
	}
	const store = new Map<string, { value: unknown; ttl: number }>();
	return {
		WclQueryError,
		store,
		getMyWowRoster: vi.fn(),
		executeWclQuery: vi.fn(),
		memoryCacheSet: vi.fn((key: string, value: unknown, ttl: number) => {
			store.set(key, { value, ttl });
		})
	};
});
vi.mock('$lib/data/myWowRoster', () => ({ getMyWowRoster: mocks.getMyWowRoster }));
vi.mock('$lib/server/wclGraphQL', () => ({
	executeWclQuery: mocks.executeWclQuery,
	WclQueryError: mocks.WclQueryError
}));
vi.mock('$lib/server/memoryCache', () => ({
	memoryCacheGet: (key: string) => mocks.store.get(key)?.value,
	memoryCacheSet: mocks.memoryCacheSet
}));
vi.mock('$lib/server/logger', () => ({
	logServerError: vi.fn(),
	logServerWarn: vi.fn(),
	handleApiError: () =>
		new Response(JSON.stringify({ error: 'Internal Server Error.' }), { status: 500 })
}));

import { GET } from '../+server';

type Event = Parameters<typeof GET>[0];

async function call(userId: string | null = 'user-1') {
	const headers: Record<string, string> = {};
	const locals = { getSession: async () => (userId ? { user: { id: userId } } : null) };
	const response = (await GET({
		locals,
		setHeaders: (h: Record<string, string>) => Object.assign(headers, h)
	} as unknown as Event)) as Response;
	return { response, headers };
}

const ROSTER = {
	characters: [
		{
			characterName: 'Testpriest',
			realm: 'made-up-realm',
			region: 'eu',
			level: 90,
			guildName: 'Fictional Guild',
			guildRealm: 'made-up-realm',
			guildRegion: 'eu'
		},
		{
			characterName: 'Lowalt',
			realm: 'made-up-realm',
			region: 'eu',
			level: 20,
			guildName: 'Other Guild'
		},
		{
			characterName: 'Testmage',
			realm: 'second-realm',
			region: 'us',
			level: 90,
			guildName: 'Second Guild'
		}
	]
};

function report(code: string, guild: string, startTime: number) {
	return {
		code,
		title: `Raid ${code}`,
		startTime,
		endTime: startTime + 1000,
		guild: { name: guild },
		owner: { name: 'Logger' }
	};
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.store.clear();
	mocks.getMyWowRoster.mockResolvedValue(ROSTER);
	mocks.executeWclQuery.mockImplementation(async (_query: string, vars: { name: string }) => ({
		reportData: {
			reports: {
				data:
					vars.name === 'Fictional Guild'
						? [report('aaa', 'Fictional Guild', 200), report('bbb', 'Fictional Guild', 100)]
						: [report('ccc', 'Second Guild', 300)]
			}
		}
	}));
});

describe('GET /api/character-reports', () => {
	it('asks for sign-in first', async () => {
		const { response } = await call(null);
		expect(response.status).toBe(401);
	});

	it("lists the recent reports of the guilds of the user's max-level characters", async () => {
		const { response, headers } = await call();
		expect(response.status).toBe(200);
		const body = await response.json();
		expect(body.reports.map((r: { code: string }) => r.code)).toEqual(['ccc', 'aaa', 'bbb']);
		expect(body.reports[0]).toEqual({
			code: 'ccc',
			title: 'Raid ccc',
			timestamp: 300,
			guild: { name: 'Second Guild' },
			owner: { name: 'Logger' }
		});
		expect(body.guilds).toEqual([
			{ name: 'Fictional Guild', count: 2 },
			{ name: 'Second Guild', count: 1 }
		]);
		// Only levels and guilds are needed, so no scores are looked up.
		expect(mocks.getMyWowRoster).toHaveBeenCalledWith('user-1', { scores: false });
		// The low-level character's guild is not queried.
		expect(mocks.executeWclQuery).toHaveBeenCalledTimes(2);
		// Kept for five minutes on the server, never by the browser.
		expect(mocks.store.get('character-reports:user-1')?.ttl).toBe(5 * 60 * 1000);
		expect(headers['cache-control']).toBe('private, no-cache');
	});

	it('answers a repeat request from the server cache', async () => {
		await call();
		const { response } = await call();
		expect((await response.json()).reports).toHaveLength(3);
		expect(mocks.getMyWowRoster).toHaveBeenCalledTimes(1);
		expect(mocks.executeWclQuery).toHaveBeenCalledTimes(2);
	});

	it('keeps an answer for only 30 seconds when Warcraft Logs is down for a guild', async () => {
		mocks.executeWclQuery.mockImplementation(async (_query: string, vars: { name: string }) => {
			if (vars.name === 'Second Guild') throw new mocks.WclQueryError('HTTP 502', 'http');
			return { reportData: { reports: { data: [report('aaa', 'Fictional Guild', 200)] } } };
		});
		const { response, headers } = await call();
		expect(response.status).toBe(200);
		expect((await response.json()).reports.map((r: { code: string }) => r.code)).toEqual(['aaa']);
		expect(mocks.store.get('character-reports:user-1')?.ttl).toBe(30 * 1000);
		expect(headers['cache-control']).toBe('no-store');
	});

	it('treats a guild Warcraft Logs does not know as an answer', async () => {
		mocks.executeWclQuery.mockImplementation(async (_query: string, vars: { name: string }) => {
			if (vars.name === 'Second Guild') {
				throw new mocks.WclQueryError('GraphQL errors', 'graphql', [{ message: 'No guild' }]);
			}
			return { reportData: { reports: { data: [report('aaa', 'Fictional Guild', 200)] } } };
		});
		await call();
		expect(mocks.store.get('character-reports:user-1')?.ttl).toBe(5 * 60 * 1000);
	});

	it('does not keep "no reports" for long when the roster cannot be read', async () => {
		mocks.getMyWowRoster.mockRejectedValue(new Error('database unavailable'));
		const { response, headers } = await call();
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ reports: [], guilds: [] });
		expect(mocks.store.get('character-reports:user-1')?.ttl).toBe(30 * 1000);
		expect(headers['cache-control']).toBe('no-store');
	});

	it('keeps a real "no guilds" answer for the full five minutes', async () => {
		mocks.getMyWowRoster.mockResolvedValue({ characters: [] });
		await call();
		expect(mocks.store.get('character-reports:user-1')?.ttl).toBe(5 * 60 * 1000);
		expect(mocks.executeWclQuery).not.toHaveBeenCalled();
	});
});
