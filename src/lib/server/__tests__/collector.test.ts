import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
	getCollectorState: vi.fn(),
	saveCollectorState: vi.fn(),
	saveLeaderboardRuns: vi.fn(),
	pruneLeaderboardRuns: vi.fn(),
	charactersDueScore: vi.fn(),
	setKnownScore: vi.fn(),
	deferKnownScore: vi.fn()
}));
vi.mock('$lib/db/playerCollection', () => db);
vi.mock('../logger', () => ({ logServerWarn: vi.fn() }));
vi.mock('$lib/auth/blizzardTokenCache', () => ({ getOrRefreshBlizzardAccessToken: vi.fn() }));

import {
	crawlLeaderboards,
	RECRAWL_AFTER_MS,
	refreshKnownScores,
	SCORE_RETRY_MS,
	SCORE_STALE_MS
} from '../collector';
import type { ScoreSource } from '../scoreSources';

const now = new Date('2026-12-07T12:00:00Z');

/** Five realms; realm 3 has two dungeons, the rest one. */
function gameData(failRealm?: number) {
	return vi.fn(async (path: string) => {
		if (path === '/data/wow/mythic-keystone/period/index') return { current_period: { id: 50 } };
		if (path === '/data/wow/connected-realm/index') {
			return {
				connected_realms: [1, 2, 3, 4, 5].map((id) => ({ href: `x/connected-realm/${id}?n` }))
			};
		}
		const realm = Number(path.match(/connected-realm\/(\d+)/)?.[1]);
		if (realm === failRealm) throw new Error('boom');
		if (path.endsWith('/index')) {
			return { current_leaderboards: (realm === 3 ? [9, 10] : [9]).map((id) => ({ id })) };
		}
		return {
			leading_groups: [
				{
					duration: 1000,
					completed_timestamp: realm,
					keystone_level: 12,
					members: [{ profile: { name: 'A', realm: { slug: 'r' } }, specialization: { id: 63 } }]
				}
			]
		};
	});
}

const limits = (maxBoards: number) => ({ maxBoards, budgetMs: 60_000 });
const state = (cursor: number, board = 0, extra: object = {}) => ({
	period: 50,
	realmIds: [1, 2, 3, 4, 5],
	cursor,
	board,
	updatedAt: now,
	dungeons: null,
	...extra
});
const INDEX_3 = '/data/wow/connected-realm/3/mythic-leaderboard/index';
const realm3Dungeons = { dungeons: { realmId: 3, ids: [9, 10] } };

beforeEach(() => {
	vi.clearAllMocks();
	db.saveLeaderboardRuns.mockResolvedValue(1);
});

describe('crawlLeaderboards', () => {
	it('starts a crawl, prunes old runs and saves its place after each leaderboard', async () => {
		db.getCollectorState.mockResolvedValue(null);
		const progress = await crawlLeaderboards('eu', gameData(), limits(2), now);
		expect(db.pruneLeaderboardRuns).toHaveBeenCalledOnce();
		expect(db.saveLeaderboardRuns).toHaveBeenCalledTimes(2);
		// The new crawl, then once per leaderboard.
		expect(db.saveCollectorState).toHaveBeenCalledTimes(3);
		expect(db.saveCollectorState).toHaveBeenNthCalledWith(1, 'eu', state(0));
		expect(db.saveCollectorState).toHaveBeenLastCalledWith('eu', state(2));
		expect(progress).toMatchObject({
			realmsDone: 2,
			realmsTotal: 5,
			boards: 2,
			runs: 2,
			remaining: true
		});
	});

	it('stops inside a realm and resumes at the next leaderboard', async () => {
		db.getCollectorState.mockResolvedValue(state(2));
		const get = gameData();
		const first = await crawlLeaderboards('eu', get, limits(1), now);
		expect(first).toMatchObject({ realmsDone: 2, boards: 1, remaining: true });
		// The realm's dungeon list is stored with the position.
		expect(db.saveCollectorState).toHaveBeenLastCalledWith('eu', state(2, 1, realm3Dungeons));
		expect(get).toHaveBeenCalledWith('/data/wow/connected-realm/3/mythic-leaderboard/9/period/50');

		db.getCollectorState.mockResolvedValue(state(2, 1));
		const second = await crawlLeaderboards('eu', get, limits(1), now);
		expect(second).toMatchObject({ realmsDone: 3, boards: 1 });
		expect(db.saveCollectorState).toHaveBeenLastCalledWith('eu', state(3, 0));
		expect(get).toHaveBeenCalledWith('/data/wow/connected-realm/3/mythic-leaderboard/10/period/50');
	});

	it('reuses the stored dungeon list when it continues the same realm', async () => {
		db.getCollectorState.mockResolvedValue(state(2, 1, realm3Dungeons));
		const get = gameData();
		const progress = await crawlLeaderboards('eu', get, limits(1), now);
		expect(progress).toMatchObject({ realmsDone: 3, boards: 1 });
		expect(get).not.toHaveBeenCalledWith(INDEX_3);
		expect(get).toHaveBeenCalledWith('/data/wow/connected-realm/3/mythic-leaderboard/10/period/50');
		// Realm 4 is next: realm 3's list is no use to it.
		expect(db.saveCollectorState).toHaveBeenLastCalledWith('eu', state(3, 0));
	});

	it('reads the dungeon list once for a realm it moves to, not a stored list of another', async () => {
		db.getCollectorState.mockResolvedValue(state(2, 0, { dungeons: { realmId: 2, ids: [9] } }));
		const get = gameData();
		await crawlLeaderboards('eu', get, limits(2), now);
		expect(get.mock.calls.filter(([path]) => path === INDEX_3)).toHaveLength(1);
		expect(db.saveCollectorState).toHaveBeenLastCalledWith('eu', state(3, 0));
	});

	it('reads older rows without a board position from the start of the realm', async () => {
		db.getCollectorState.mockResolvedValue({ ...state(4), board: 0 });
		const progress = await crawlLeaderboards('eu', gameData(), limits(5), now);
		expect(progress).toMatchObject({ realmsDone: 5, boards: 1, remaining: false });
	});

	it('continues from the cursor and skips a failing realm', async () => {
		db.getCollectorState.mockResolvedValue(state(3));
		const progress = await crawlLeaderboards('eu', gameData(4), limits(5), now);
		expect(db.pruneLeaderboardRuns).not.toHaveBeenCalled();
		expect(progress).toMatchObject({ realmsDone: 5, failedRealms: [4], remaining: false });
	});

	it('starts no leaderboard once the time budget is spent, but always reads one', async () => {
		db.getCollectorState.mockResolvedValue(state(0));
		let t = 0;
		const clock = () => (t += 25_000);
		const progress = await crawlLeaderboards(
			'eu',
			gameData(),
			{ maxBoards: 10, budgetMs: 20_000 },
			now,
			clock
		);
		expect(progress).toMatchObject({ boards: 1, realmsDone: 1, remaining: true });
	});

	it('does nothing when a recent crawl of this week is done', async () => {
		db.getCollectorState.mockResolvedValue({
			...state(2),
			realmIds: [1, 2],
			updatedAt: new Date(now.getTime() - 60_000)
		});
		const progress = await crawlLeaderboards('eu', gameData(), limits(3), now);
		expect(db.saveLeaderboardRuns).not.toHaveBeenCalled();
		expect(progress.remaining).toBe(false);
	});

	it('starts over in a new week or after the recrawl interval', async () => {
		db.getCollectorState.mockResolvedValue({ ...state(2), period: 49, realmIds: [1, 2] });
		expect((await crawlLeaderboards('eu', gameData(), limits(1), now)).realmsDone).toBe(1);

		db.getCollectorState.mockResolvedValue({
			...state(2),
			realmIds: [1, 2],
			updatedAt: new Date(now.getTime() - RECRAWL_AFTER_MS)
		});
		expect((await crawlLeaderboards('eu', gameData(), limits(1), now)).realmsTotal).toBe(5);
	});
});

describe('refreshKnownScores', () => {
	const keys = ['a', 'b', 'c'].map((name) => ({ region: 'eu', realm: 'r', name }));

	function source(statuses: Record<string, number | null>, scores: Record<string, number>) {
		return {
			name: 'blizzard',
			lookup: vi.fn(async (_region: string, realm: string, name: string) => ({
				result: name in scores ? { score: scores[name], source: 'blizzard' as const } : null,
				attempts: [{ realm, name, status: statuses[name] ?? null }]
			}))
		} satisfies ScoreSource;
	}

	it('stores scores and "no score", and puts rate-limited characters back for an hour', async () => {
		db.charactersDueScore.mockResolvedValue(keys);
		const progress = await refreshKnownScores(
			'eu',
			source({ a: 200, b: 404, c: 429 }, { a: 2900 }),
			2,
			now
		);
		expect(db.setKnownScore).toHaveBeenCalledWith(keys[0], 2900, now);
		expect(db.setKnownScore).toHaveBeenCalledWith(keys[1], null, now);
		expect(db.setKnownScore).toHaveBeenCalledTimes(2);
		expect(db.deferKnownScore).not.toHaveBeenCalled();
		expect(progress).toEqual({
			checked: 2,
			found: 1,
			failed: 0,
			status: 'pending',
			remaining: true
		});
	});

	it('reports a stalled batch rather than falsely draining it', async () => {
		db.charactersDueScore.mockResolvedValue(keys);
		const progress = await refreshKnownScores('eu', source({}, {}), 2, now);
		expect(db.setKnownScore).not.toHaveBeenCalled();
		expect(progress).toEqual({
			checked: 0,
			found: 0,
			failed: 2,
			status: 'stalled',
			remaining: true
		});
		// Behind the rest of the queue, so the next batch is other characters.
		const dueAgain = new Date(now.getTime() - SCORE_STALE_MS + SCORE_RETRY_MS);
		expect(db.deferKnownScore).toHaveBeenCalledWith(keys[0], dueAgain);
		expect(db.deferKnownScore).toHaveBeenCalledWith(keys[1], dueAgain);
	});
	it('does not lose an unanswered entry in an otherwise final batch', async () => {
		db.charactersDueScore.mockResolvedValue(keys.slice(0, 2));
		const progress = await refreshKnownScores(
			'eu',
			source({ a: 200, b: 429 }, { a: 2900 }),
			2,
			now
		);
		expect(db.setKnownScore).toHaveBeenCalledTimes(1);
		expect(progress).toEqual({
			checked: 1,
			found: 1,
			failed: 1,
			status: 'pending',
			remaining: true
		});
	});

	it('stops the batch at the first rate-limited lookup and leaves the rest due', async () => {
		db.charactersDueScore.mockResolvedValue(keys);
		const lookups = source({ a: 429, b: 200, c: 200 }, { b: 2800, c: 2700 });
		const progress = await refreshKnownScores('eu', lookups, 3, now);
		expect(lookups.lookup).toHaveBeenCalledTimes(1);
		expect(db.setKnownScore).not.toHaveBeenCalled();
		// Only the refused character moves back; the others were not asked.
		expect(db.deferKnownScore).toHaveBeenCalledTimes(1);
		expect(db.deferKnownScore).toHaveBeenCalledWith(keys[0], expect.any(Date));
		expect(progress).toEqual({
			checked: 0,
			found: 0,
			failed: 1,
			status: 'stalled',
			remaining: true
		});
	});

	it('reports drained only when every due entry in the final batch is answered', async () => {
		db.charactersDueScore.mockResolvedValue(keys.slice(0, 1));
		const progress = await refreshKnownScores('eu', source({ a: 404 }, {}), 2, now);
		expect(progress).toEqual({
			checked: 1,
			found: 0,
			failed: 0,
			status: 'drained',
			remaining: false
		});
	});
});
