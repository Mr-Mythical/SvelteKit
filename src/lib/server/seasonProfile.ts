/**
 * A character's Mythic+ season profile from Battle.net: the season score and
 * the best run per dungeon, in one request. Used for guild members, where
 * every member needs both and Raider.IO would mean hundreds of extra calls.
 */
import type { BestRun } from '$lib/calculations/goalPlan';
import { dungeons } from '$lib/types/dungeons';
import type { GameDataGet } from './leaderboards';

export interface SeasonProfile {
	score: number;
	runs: BestRun[];
}

export type SeasonLookup =
	| { status: 'ok'; profile: SeasonProfile }
	/** Battle.net answered: no Mythic+ runs this season, or no such character. */
	| { status: 'none' }
	/** Rate limit, outage or timeout: try again later. */
	| { status: 'error' };

type Obj = Record<string, unknown>;

function obj(value: unknown): Obj | null {
	return value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : null;
}

function num(value: unknown): number | null {
	return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function round1(n: number): number {
	return Math.round(n * 10) / 10;
}

const normalized = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const DUNGEON_NAMES = new Map(dungeons.map((d) => [normalized(d.value), d.value]));

/** The site's name for a dungeon, so runs line up with the planners. */
export function siteDungeonName(name: string): string {
	return DUNGEON_NAMES.get(normalized(name)) ?? name;
}

export function parseCurrentSeasonId(json: unknown): number | null {
	return num(obj(obj(json)?.current_season)?.id);
}

/** Season score and best run per dungeon (the higher-rated run when a dungeon repeats). */
export function parseSeasonProfile(json: unknown): SeasonProfile | null {
	const root = obj(json);
	if (!root) return null;
	const best = new Map<string, BestRun>();
	for (const entry of Array.isArray(root.best_runs) ? root.best_runs : []) {
		const run = obj(entry);
		const dungeon = obj(run?.dungeon)?.name;
		const level = num(run?.keystone_level);
		if (typeof dungeon !== 'string' || level === null) continue;
		const rating = num(obj(run?.mythic_rating)?.rating) ?? num(obj(run?.map_rating)?.rating) ?? 0;
		const parsed: BestRun = {
			dungeon: siteDungeonName(dungeon),
			mythic_level: level,
			num_keystone_upgrades: run?.is_completed_within_time === true ? 1 : 0,
			score: round1(rating)
		};
		const previous = best.get(parsed.dungeon);
		if (!previous || parsed.score > previous.score) best.set(parsed.dungeon, parsed);
	}
	const runs = [...best.values()];
	const rating = num(obj(root.mythic_rating)?.rating);
	const score = rating ?? runs.reduce((sum, r) => sum + r.score, 0);
	return { score: round1(score), runs };
}

let seasonCache: { region: string; id: number; at: number }[] = [];
const SEASON_CACHE_MS = 60 * 60 * 1000;

/** Current Mythic+ season id for a region, cached for an hour per isolate. */
export async function currentSeasonId(
	region: string,
	gameData: GameDataGet,
	now = Date.now()
): Promise<number | null> {
	const cached = seasonCache.find((c) => c.region === region && now - c.at < SEASON_CACHE_MS);
	if (cached) return cached.id;
	const id = parseCurrentSeasonId(await gameData('/data/wow/mythic-keystone/season/index'));
	if (id !== null) {
		seasonCache = [...seasonCache.filter((c) => c.region !== region), { region, id, at: now }];
	}
	return id;
}

/** Test hook. */
export function clearSeasonCache(): void {
	seasonCache = [];
}

export async function lookupSeasonProfile(
	profile: GameDataGet,
	realm: string,
	name: string,
	seasonId: number
): Promise<SeasonLookup> {
	try {
		const json = await profile(
			`/profile/wow/character/${encodeURIComponent(realm)}/${encodeURIComponent(name.toLowerCase())}` +
				`/mythic-keystone-profile/season/${seasonId}`
		);
		if (json === null) return { status: 'none' };
		const parsed = parseSeasonProfile(json);
		return parsed ? { status: 'ok', profile: parsed } : { status: 'none' };
	} catch {
		return { status: 'error' };
	}
}
