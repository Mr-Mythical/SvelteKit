/**
 * How loadGradientLeaderboard builds the list: on the request's one client,
 * and with a failed first build logged as a build, not as a read.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({
	leaderboardStamp: vi.fn(),
	readLeaderboard: vi.fn(),
	rebuildLeaderboard: vi.fn()
}));
// Inside a request getUserDb() always hands out the same client.
const client = vi.hoisted(() => ({ client: 'request' }));
const logger = vi.hoisted(() => ({ logServerError: vi.fn() }));
vi.mock('$lib/db/gradientLeaderboard', () => store);
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => client }));
vi.mock('$lib/server/logger', () => logger);

import { gradientBar } from '$lib/calculations/gradient';
import type { ScoreTiers } from '$lib/calculations/scoreColor';
import {
	coloursKey,
	GRADIENT_LEADERBOARD_MS,
	loadGradientLeaderboard
} from '../gradientLeaderboard';

const tiers: ScoreTiers = [
	[3500, 'ff8000'],
	[200, 'ffffff']
];
const bar = gradientBar(tiers)!;
const NOW = new Date('2026-12-08T12:00:00Z');

beforeEach(() => {
	vi.clearAllMocks();
	store.readLeaderboard.mockResolvedValue([]);
	store.rebuildLeaderboard.mockResolvedValue(true);
});

describe('loadGradientLeaderboard builds', () => {
	it('logs a failed first build as a build, and shows nothing', async () => {
		store.leaderboardStamp.mockResolvedValue(null);
		store.rebuildLeaderboard.mockRejectedValue(new Error('statement timeout'));
		const board = await loadGradientLeaderboard({ bar, viewerId: null, now: NOW });
		expect(board).toBeNull();
		expect(logger.logServerError).toHaveBeenCalledTimes(1);
		expect(logger.logServerError).toHaveBeenCalledWith(
			'gradient',
			'leaderboard first build failed',
			expect.any(Error)
		);
		expect(store.readLeaderboard).not.toHaveBeenCalled();
	});

	it('still logs a failed read as a read', async () => {
		store.leaderboardStamp.mockRejectedValue(new Error('no such table'));
		expect(await loadGradientLeaderboard({ bar, viewerId: null, now: NOW })).toBeNull();
		expect(logger.logServerError).toHaveBeenCalledWith(
			'gradient',
			'leaderboard could not be read',
			expect.any(Error)
		);
	});

	it('builds on the client it reads with, or on the one it is given', async () => {
		store.leaderboardStamp.mockResolvedValue({
			builtAt: new Date(NOW.getTime() - GRADIENT_LEADERBOARD_MS - 1),
			colours: coloursKey(bar)
		});
		await loadGradientLeaderboard({ bar, viewerId: null, now: NOW, waitUntil: vi.fn() });
		expect(store.rebuildLeaderboard.mock.calls[0][1]).toBe(client);
		expect(store.readLeaderboard).toHaveBeenCalledWith(client);

		const given = { client: 'given' };
		await loadGradientLeaderboard({
			bar,
			viewerId: null,
			now: NOW,
			waitUntil: vi.fn(),
			db: given as never
		});
		expect(store.rebuildLeaderboard.mock.calls[1][1]).toBe(given);
	});
});
