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
	deferKnownScore
} from '$lib/db/playerCollection';
import type { ScoreSource } from './scoreSources';
import {
	fetchConnectedRealmIds,
	fetchCurrentPeriod,
	fetchRealmRuns,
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

export interface CrawlProgress {
	period: number;
	realmsDone: number;
	realmsTotal: number;
	runs: number;
	characters: number;
	failedRealms: number[];
	remaining: boolean;
}

export async function crawlLeaderboards(
	region: string,
	get: GameDataGet,
	realmsPerCall: number,
	now: Date = new Date()
): Promise<CrawlProgress> {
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
			runs: 0,
			characters: 0,
			failedRealms: [],
			remaining: false
		};
	}

	if (!state || newWeek || due) {
		const realmIds = await fetchConnectedRealmIds(get);
		if (realmIds.length === 0) throw new Error('No connected realms');
		state = { period, realmIds, cursor: 0, updatedAt: now };
		await pruneLeaderboardRuns(new Date(now.getTime() - KEEP_RUNS_MS));
	}

	const batch = state.realmIds.slice(state.cursor, state.cursor + realmsPerCall);
	let runs = 0;
	let characters = 0;
	const failedRealms: number[] = [];
	for (const realmId of batch) {
		try {
			const realmRuns = await fetchRealmRuns(get, realmId, period);
			runs += realmRuns.length;
			characters += await saveLeaderboardRuns(region, period, realmRuns, now);
		} catch (error) {
			// Skip a broken realm rather than retrying it forever.
			failedRealms.push(realmId);
			logServerWarn('collector', `realm ${region}/${realmId} failed`, error);
		}
	}

	const cursor = state.cursor + batch.length;
	await saveCollectorState(region, { ...state, cursor, updatedAt: now });
	return {
		period,
		realmsDone: cursor,
		realmsTotal: state.realmIds.length,
		runs,
		characters,
		failedRealms,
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

/** Look up scores for characters with none or a stale one. */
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
	for (const key of batch) {
		const { result, attempts } = await source.lookup(key.region, key.realm, key.name);
		// Only an answer (score, no rating, not found) counts. Rate limits and
		// outages put the row back in the queue, an hour from now, behind the rest.
		if (!result && !attempts.some((a) => a.status === 200 || a.status === 404)) {
			await deferKnownScore(key, new Date(now.getTime() - SCORE_STALE_MS + SCORE_RETRY_MS));
			continue;
		}
		answered += 1;
		if (result) found += 1;
		await setKnownScore(key, result?.score ?? null, now);
	}
	const failed = batch.length - answered;
	const remaining = failed > 0 || due.length > batch.length;
	// Never claim an unanswered score was processed. Stop this drain on a stalled
	// batch, but leave the due rows eligible for the next scheduled run.
	const status = !remaining ? 'drained' : answered > 0 ? 'pending' : 'stalled';
	return { checked: answered, found, failed, status, remaining };
}
