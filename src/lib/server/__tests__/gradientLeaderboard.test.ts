import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({
	leaderboardStamp: vi.fn(),
	readLeaderboard: vi.fn(),
	rebuildLeaderboard: vi.fn()
}));
const db = vi.hoisted(() => ({ connection: 'one' }));
vi.mock('$lib/db/gradientLeaderboard', () => store);
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => db }));
vi.mock('$lib/server/logger', () => ({ logServerError: vi.fn() }));

import { gradientBar } from '$lib/calculations/gradient';
import type { ScoreTiers } from '$lib/calculations/scoreColor';
import {
	coloursKey,
	GRADIENT_LEADERBOARD_MS,
	loadGradientLeaderboard
} from '../gradientLeaderboard';

const tiers: ScoreTiers = [
	[3500, 'ff8000'],
	[2500, '0070dd'],
	[200, 'ffffff']
];
const bar = gradientBar(tiers)!;
const NOW = new Date('2026-12-08T12:00:00Z');
const fresh = () => ({ builtAt: new Date(NOW.getTime() - 60_000), colours: coloursKey(bar) });

function stored(position: number, userId: string, changes: object = {}) {
	return {
		position,
		userId,
		main: {
			region: 'eu',
			realm: 'tarren-mill',
			keyName: `char${position}`,
			name: `Char${position}`,
			className: 'Mage'
		},
		scores: [3000 - position * 10],
		preferences: {},
		profileExists: true,
		...changes
	};
}

const load = (changes: Partial<Parameters<typeof loadGradientLeaderboard>[0]> = {}) =>
	loadGradientLeaderboard({ bar, viewerId: null, now: NOW, ...changes });

beforeEach(() => {
	vi.clearAllMocks();
	store.leaderboardStamp.mockResolvedValue(fresh());
	store.readLeaderboard.mockResolvedValue([stored(1, 'a'), stored(2, 'b'), stored(3, 'c')]);
	store.rebuildLeaderboard.mockResolvedValue(undefined);
});

describe('loadGradientLeaderboard', () => {
	it('reads a current list without building it', async () => {
		const board = await load();
		expect(store.rebuildLeaderboard).not.toHaveBeenCalled();
		expect(board?.entries.map((e) => e.name)).toEqual(['Char1', 'Char2', 'Char3']);
		expect(board?.entries[0]).toEqual({
			rank: 1,
			name: 'Char1',
			className: 'Mage',
			href: '/character/eu/tarren-mill/char1',
			scores: [2990],
			you: false
		});
	});

	it('builds the list the first time, and waits for it', async () => {
		store.leaderboardStamp.mockResolvedValueOnce(null).mockResolvedValueOnce(fresh());
		const board = await load();
		expect(store.rebuildLeaderboard).toHaveBeenCalledTimes(1);
		expect(store.rebuildLeaderboard.mock.calls[0][1]).toBe(db);
		expect(board?.entries).toHaveLength(3);
	});

	it('serves an old list and builds it again after the response', async () => {
		store.leaderboardStamp.mockResolvedValue({
			builtAt: new Date(NOW.getTime() - GRADIENT_LEADERBOARD_MS - 1),
			colours: coloursKey(bar)
		});
		const waitUntil = vi.fn();
		const board = await load({ waitUntil });
		expect(board?.entries).toHaveLength(3);
		expect(store.rebuildLeaderboard).toHaveBeenCalledTimes(1);
		expect(waitUntil).toHaveBeenCalledTimes(1);
	});

	it('builds again when the score colours changed', async () => {
		store.leaderboardStamp.mockResolvedValue({ ...fresh(), colours: 'other' });
		await load({ waitUntil: vi.fn() });
		expect(store.rebuildLeaderboard).toHaveBeenCalledTimes(1);
	});

	it('hands the build a rule for a current list', async () => {
		store.leaderboardStamp.mockResolvedValueOnce(null).mockResolvedValueOnce(fresh());
		await load();
		const { isCurrent, colours } = store.rebuildLeaderboard.mock.calls[0][0];
		expect(colours).toBe(coloursKey(bar));
		expect(isCurrent(null)).toBe(false);
		expect(isCurrent(fresh())).toBe(true);
		expect(isCurrent({ ...fresh(), colours: 'other' })).toBe(false);
	});

	it('leaves out a profile made private or deleted since, and counts places again', async () => {
		store.readLeaderboard.mockResolvedValue([
			stored(1, 'a', { preferences: { publicProfile: false } }),
			stored(2, 'b'),
			stored(3, 'c', { profileExists: false, preferences: null }),
			stored(4, 'd')
		]);
		const board = await load();
		expect(board?.entries.map((e) => [e.rank, e.name])).toEqual([
			[1, 'Char2'],
			[2, 'Char4']
		]);
	});

	it('marks the viewer’s own entry, and only that one', async () => {
		const board = await load({ viewerId: 'b' });
		expect(board?.entries.map((e) => e.you)).toEqual([false, true, false]);
		// Account ids stay on the server.
		expect(JSON.stringify(board)).not.toContain('"userId"');
	});

	it('has nothing without the score colours', async () => {
		expect(await load({ bar: null })).toBeNull();
		expect(store.leaderboardStamp).not.toHaveBeenCalled();
	});

	it('has nothing when the list cannot be read, as before its migration', async () => {
		store.leaderboardStamp.mockRejectedValue(new Error('relation does not exist'));
		expect(await load()).toBeNull();
	});

	it('keeps serving the old list when the build fails', async () => {
		store.leaderboardStamp.mockResolvedValue({ ...fresh(), colours: 'other' });
		store.rebuildLeaderboard.mockRejectedValue(new Error('down'));
		const waitUntil = vi.fn();
		const board = await load({ waitUntil });
		expect(board?.entries).toHaveLength(3);
		await expect(waitUntil.mock.calls[0][0]).resolves.toBeUndefined();
	});
});
