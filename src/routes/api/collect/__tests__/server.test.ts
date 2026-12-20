import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	crawlLeaderboards: vi.fn(),
	refreshKnownScores: vi.fn(),
	refreshTrackedGuilds: vi.fn(),
	deleteExpiredSessions: vi.fn(),
	logServerError: vi.fn()
}));
vi.mock('$lib/server/privateEnv', () => ({ env: { COLLECTOR_SECRET: 'test-secret' } }));
vi.mock('$lib/server/collector', () => ({
	crawlLeaderboards: mocks.crawlLeaderboards,
	refreshKnownScores: mocks.refreshKnownScores,
	DEFAULT_CRAWL_LIMITS: { maxBoards: 16, budgetMs: 15_000 }
}));
vi.mock('$lib/server/leaderboards', () => ({ blizzardGameData: () => async () => null }));
vi.mock('$lib/server/scoreSources', () => ({ blizzardScoreSource: { name: 'blizzard' } }));
vi.mock('$lib/server/guildService', () => ({ refreshTrackedGuilds: mocks.refreshTrackedGuilds }));
vi.mock('$lib/db/users', () => ({ deleteExpiredSessions: mocks.deleteExpiredSessions }));
vi.mock('$lib/server/logger', () => ({
	handleApiError: (_scope: string, _error: unknown, message = 'Internal Server Error.') =>
		new Response(JSON.stringify({ error: message }), { status: 500 }),
	logServerError: mocks.logServerError
}));

import { POST as leaderboards } from '../leaderboards/+server';
import { POST as scores } from '../scores/+server';
import { POST as guilds } from '../guilds/+server';

type Handler = (event: { request: Request; url: URL }) => Response | Promise<Response>;

function call(handler: unknown, path: string, secret = 'test-secret'): Promise<Response> {
	const url = new URL(`http://localhost${path}`);
	const request = new Request(url, {
		method: 'POST',
		headers: { authorization: `Bearer ${secret}` }
	});
	return Promise.resolve((handler as Handler)({ request, url }));
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.crawlLeaderboards.mockResolvedValue({ remaining: false });
	mocks.refreshKnownScores.mockResolvedValue({ status: 'drained', remaining: false });
	mocks.refreshTrackedGuilds.mockResolvedValue({ remaining: false });
	mocks.deleteExpiredSessions.mockResolvedValue(0);
});

describe('POST /api/collect/leaderboards', () => {
	const boardsAsked = () => mocks.crawlLeaderboards.mock.calls[0][2].maxBoards;

	it('reads two leaderboards by default, to stay within the CPU limit', async () => {
		expect((await call(leaderboards, '/api/collect/leaderboards?region=eu')).status).toBe(200);
		expect(boardsAsked()).toBe(2);
	});

	it.each([
		['boards=16', 2],
		['boards=40', 2],
		['realms=2', 2],
		['boards=1', 1],
		['boards=-4', 1]
	])('turns %s into %i leaderboards', async (query, expected) => {
		await call(leaderboards, `/api/collect/leaderboards?region=eu&${query}`);
		expect(boardsAsked()).toBe(expected);
	});

	it('needs the collector secret and a known region', async () => {
		expect((await call(leaderboards, '/api/collect/leaderboards?region=eu', 'nope')).status).toBe(
			401
		);
		expect((await call(leaderboards, '/api/collect/leaderboards?region=xx')).status).toBe(400);
		expect(mocks.crawlLeaderboards).not.toHaveBeenCalled();
	});
});

describe('POST /api/collect/scores', () => {
	const limitAsked = () => mocks.refreshKnownScores.mock.calls[0][2];

	it.each([
		['', 10],
		['&limit=5', 5],
		['&limit=40', 12],
		['&limit=0', 10]
	])('looks up the right number of characters for "%s"', async (query, expected) => {
		await call(scores, `/api/collect/scores?region=eu${query}`);
		expect(limitAsked()).toBe(expected);
	});
});

describe('POST /api/collect/guilds', () => {
	const budgetAsked = () => mocks.refreshTrackedGuilds.mock.calls[0][1];

	it.each([
		['', 30],
		['&budget=12', 12],
		['&budget=100', 40],
		['&budget=1', 3]
	])('spends the right budget for "%s"', async (query, expected) => {
		await call(guilds, `/api/collect/guilds?region=eu${query}`);
		expect(budgetAsked()).toBe(expected);
	});

	it('deletes expired sessions once a run, on the call that finishes the US queue', async () => {
		mocks.refreshTrackedGuilds.mockResolvedValue({ guilds: 2, remaining: false });
		mocks.deleteExpiredSessions.mockResolvedValue(5);
		const response = await call(guilds, '/api/collect/guilds?region=us');
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ guilds: 2, remaining: false, sessionsDeleted: 5 });
		expect(mocks.deleteExpiredSessions).toHaveBeenCalledTimes(1);
	});

	it('leaves sessions alone while the US queue has more, and for other regions', async () => {
		mocks.refreshTrackedGuilds.mockResolvedValue({ remaining: true });
		await call(guilds, '/api/collect/guilds?region=us');
		mocks.refreshTrackedGuilds.mockResolvedValue({ remaining: false });
		const response = await call(guilds, '/api/collect/guilds?region=eu');
		expect(await response.json()).toEqual({ remaining: false });
		expect(mocks.deleteExpiredSessions).not.toHaveBeenCalled();
	});

	it('still returns the guild result when the session delete fails', async () => {
		mocks.refreshTrackedGuilds.mockResolvedValue({ guilds: 1, remaining: false });
		mocks.deleteExpiredSessions.mockRejectedValue(new Error('database down'));
		const response = await call(guilds, '/api/collect/guilds?region=us');
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ guilds: 1, remaining: false });
		expect(mocks.logServerError).toHaveBeenCalled();
	});
});
