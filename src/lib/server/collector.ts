/**
 * Player collection: walks a region's connected realms a few at a time and
 * stores every leaderboard run, then looks up scores for the characters found.
 * Both steps are called repeatedly by a scheduler (see README).
 */
import {
	charactersDueScore,
	getCollectorState,
	pruneLeaderboardRuns,
	saveCollectorState,
	saveLeaderboardRuns,
	setKnownScore,
	deferKnownScore,
	type CollectorDungeons
} from '$lib/db/playerCollection';
import type { ScoreSource } from './scoreSources';
import {
	fetchConnectedRealmIds,
	fetchCurrentPeriod,
	fetchLeaderboardDungeons,
	fetchLeaderboardRuns,
	type GameDataGet
} from './leaderboards';
import { logServerWarn } from './logger';

/** A finished crawl starts over after this long, to pick up new runs. */
export const RECRAWL_AFTER_MS = 12 * 60 * 60 * 1000;
/** Runs older than this are dropped; "played with" covers about two months. */
export const KEEP_RUNS_MS = 8 * 7 * 24 * 60 * 60 * 1000;
/** Scores older than this are looked up again. */
export const SCORE_STALE_MS = 3 * 24 * 60 * 60 * 1000;
/** A character Battle.net did not answer for is asked again after this long. */
export const SCORE_RETRY_MS = 60 * 60 * 1000;

/**
 * How much one call crawls. A realm has one leaderboard per dungeon; a call
 * reads leaderboards until `maxBoards` or until `budgetMs` has passed, and
 * always reads at least one. Each leaderboard is one Blizzard request (up to 3
 * with retries); a call also fetches the token, the current period, the realm
 * index when a crawl starts and the dungeon list of a realm it has not stored
 * yet. Each leaderboard is about 1 MB to parse and store, so the default is
 * small enough for the free plan's 10 ms of CPU per call: callers call again
 * rather than read more per call. `budgetMs` is wall time and does not guard
 * CPU.
 */
export interface CrawlLimits {
	maxBoards: number;
	budgetMs: number;
}

export const DEFAULT_CRAWL_LIMITS: CrawlLimits = { maxBoards: 2, budgetMs: 15_000 };

export interface CrawlProgress {
	period: number;
	realmsDone: number;
	realmsTotal: number;
	/** Leaderboards read by this call. */
	boards: number;
	runs: number;
	characters: number;
	/** Realms of which this call could not read a leaderboard or the dungeon list. */
	failedRealms: number[];
	remaining: boolean;
}

/**
 * Walks a region's connected realms one dungeon leaderboard at a time and
 * stores the position after each, so a call that is cut off loses at most the
 * leaderboard it was on. Small regions have few realms with very large
 * leaderboards (Korea: 5 realms, 8 boards of 500 runs each), so a whole realm
 * does not fit in one call.
 */
export async function crawlLeaderboards(
	region: string,
	get: GameDataGet,
	limits: CrawlLimits = DEFAULT_CRAWL_LIMITS,
	now: Date = new Date(),
	clock: () => number = Date.now
): Promise<CrawlProgress> {
	const startedAt = clock();
	const period = await fetchCurrentPeriod(get);
	if (period === null) throw new Error('No current Mythic+ period');

	let state = await getCollectorState(region);
	const finished = state !== null && state.cursor >= state.realmIds.length;
	const newWeek = state === null || state.period !== period;
	const due = finished && now.getTime() - state!.updatedAt.getTime() >= RECRAWL_AFTER_MS;

	if (state && finished && !newWeek && !due) {
		return {
			period,
			realmsDone: state.realmIds.length,
			realmsTotal: state.realmIds.length,
			boards: 0,
			runs: 0,
			characters: 0,
			failedRealms: [],
			remaining: false
		};
	}

	if (!state || newWeek || due) {
		const realmIds = await fetchConnectedRealmIds(get);
		if (realmIds.length === 0) throw new Error('No connected realms');
		state = { period, realmIds, cursor: 0, board: 0, updatedAt: now, dungeons: null };
		await pruneLeaderboardRuns(new Date(now.getTime() - KEEP_RUNS_MS));
		await saveCollectorState(region, state);
	}

	let { cursor, board } = state;
	let boards = 0;
	// Every step makes a Blizzard request; a realm without leaderboards is a step too.
	let steps = 0;
	let runs = 0;
	let characters = 0;
	const failedRealms = new Set<number>();
	// The dungeon list of the realm at the cursor, stored with the position so
	// a call that continues a realm does not spend a request reading it again.
	let dungeons: CollectorDungeons | null =
		state.dungeons?.realmId === state.realmIds[cursor] ? state.dungeons : null;
	const save = () =>
		saveCollectorState(region, {
			...state!,
			cursor,
			board,
			updatedAt: now,
			// Only the list of the realm the next call starts on is worth keeping.
			dungeons: dungeons?.realmId === state!.realmIds[cursor] ? dungeons : null
		});

	while (
		cursor < state.realmIds.length &&
		steps < limits.maxBoards &&
		(steps === 0 || clock() - startedAt < limits.budgetMs)
	) {
		steps += 1;
		const realmId = state.realmIds[cursor];
		if (dungeons?.realmId !== realmId) {
			try {
				dungeons = { realmId, ids: await fetchLeaderboardDungeons(get, realmId) };
			} catch (error) {
				// Skip a broken realm rather than retrying it forever.
				failedRealms.add(realmId);
				logServerWarn('collector', `realm ${region}/${realmId} failed`, error);
				dungeons = { realmId, ids: [] };
			}
		}
		if (board < dungeons.ids.length) {
			const dungeonId = dungeons.ids[board];
			try {
				const boardRuns = await fetchLeaderboardRuns(get, realmId, dungeonId, period);
				runs += boardRuns.length;
				characters += await saveLeaderboardRuns(region, period, boardRuns, now);
			} catch (error) {
				failedRealms.add(realmId);
				logServerWarn('collector', `leaderboard ${region}/${realmId}/${dungeonId} failed`, error);
			}
			board += 1;
			boards += 1;
		}
		if (board >= dungeons.ids.length) {
			cursor += 1;
			board = 0;
		}
		await save();
	}

	return {
		period,
		realmsDone: cursor,
		realmsTotal: state.realmIds.length,
		boards,
		runs,
		characters,
		failedRealms: [...failedRealms],
		remaining: cursor < state.realmIds.length
	};
}

export interface ScoreProgress {
	checked: number;
	found: number;
	failed: number;
	status: 'drained' | 'pending' | 'stalled';
	remaining: boolean;
}

/**
 * Look up scores for characters with none or a stale one. Stops at the first
 * lookup Battle.net answers with a 429: the rest of the batch would most
 * likely be refused too, each refusal costing up to three subrequests, so it
 * stays due for a later call.
 */
export async function refreshKnownScores(
	region: string,
	source: ScoreSource,
	limit: number,
	now: Date = new Date()
): Promise<ScoreProgress> {
	const due = await charactersDueScore(region, new Date(now.getTime() - SCORE_STALE_MS), limit + 1);
	const batch = due.slice(0, limit);
	let found = 0;
	let answered = 0;
	let failed = 0;
	let stoppedEarly = false;
	for (const [index, key] of batch.entries()) {
		const { result, attempts } = await source.lookup(key.region, key.realm, key.name);
		const rateLimited = attempts.some((a) => a.status === 429);
		// Only an answer (score, no rating, not found) counts. Rate limits and
		// outages put the row back in the queue, an hour from now, behind the rest.
		if (!result && !attempts.some((a) => a.status === 200 || a.status === 404)) {
			failed += 1;
			await deferKnownScore(key, new Date(now.getTime() - SCORE_STALE_MS + SCORE_RETRY_MS));
		} else {
			answered += 1;
			if (result) found += 1;
			await setKnownScore(key, result?.score ?? null, now);
		}
		if (rateLimited && index < batch.length - 1) {
			stoppedEarly = true;
			break;
		}
	}
	const remaining = failed > 0 || stoppedEarly || due.length > batch.length;
	// Never claim an unanswered score was processed. Stop this drain on a stalled
	// batch, but leave the due rows eligible for the next scheduled run.
	const status = !remaining ? 'drained' : answered > 0 ? 'pending' : 'stalled';
	return { checked: answered, found, failed, status, remaining };
}
