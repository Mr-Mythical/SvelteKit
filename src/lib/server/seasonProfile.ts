/**
 * A character's Mythic+ season profile from Battle.net, in one request: the
 * season score with its colour, and the best run per dungeon with when it was
 * timed and the spec the character played. Used for guild members, character
 * pages, the Discord bot and team plans.
 */
import type { BestRun } from '$lib/calculations/goalPlan';
import { keystoneUpgrades } from '$lib/calculations/mythicWeek';
import { seasonDungeon, SEASON_DUNGEONS } from '$lib/data/season';
import { specById } from '$lib/data/specIds';
import { dungeons } from '$lib/types/dungeons';
import type { GameDataGet } from './leaderboards';

export interface SeasonProfile {
	score: number;
	runs: BestRun[];
	/** Battle.net's colour for the score, as #rrggbb. */
	color: string | null;
	/** The character's name as Battle.net writes it. */
	name: string | null;
	/** The class of the specs played in the runs. */
	className: string | null;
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

function str(value: unknown): string | null {
	return typeof value === 'string' && value ? value : null;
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

const TIMERS = new Map(SEASON_DUNGEONS.map((d) => [normalized(d.name), d.timerMs]));

/** A season dungeon's timer, by Battle.net's dungeon id or by name. */
export function dungeonTimerMs(id: number | null, name: string): number | null {
	return (
		(id !== null ? seasonDungeon(id)?.timerMs : undefined) ?? TIMERS.get(normalized(name)) ?? null
	);
}

/** 0 over time, else 1–3 from the time left; 1 when the timer is unknown. */
function upgradesFor(timed: boolean, durationMs: number | null, timerMs: number | null): number {
	if (!timed) return 0;
	return durationMs !== null && timerMs !== null
		? Math.max(1, keystoneUpgrades(durationMs, timerMs))
		: 1;
}

/** Battle.net's rating colour (`{ r, g, b }`, 0–255) as #rrggbb. */
export function ratingColorHex(value: unknown): string | null {
	const color = obj(value);
	const parts = [num(color?.r), num(color?.g), num(color?.b)];
	if (parts.some((p) => p === null)) return null;
	return `#${parts.map((p) => Math.round(p!).toString(16).padStart(2, '0')).join('')}`;
}

export function parseCurrentSeasonId(json: unknown): number | null {
	return num(obj(obj(json)?.current_season)?.id);
}

/** Who a run member is: `character` on profile runs, `profile` on leaderboards. */
function memberIs(member: Obj | null, name: string, realm: string | null): boolean {
	const who = obj(member?.character) ?? obj(member?.profile);
	const memberName = str(who?.name);
	if (!memberName || memberName.toLowerCase() !== name) return false;
	const memberRealm = str(obj(who?.realm)?.slug);
	return !realm || !memberRealm || memberRealm === realm;
}

/**
 * Season score and best run per dungeon (the higher-rated run when a dungeon
 * repeats), with the time each was timed and the character's spec in it.
 */
export function parseSeasonProfile(json: unknown): SeasonProfile | null {
	const root = obj(json);
	if (!root) return null;
	const character = obj(root.character);
	const name = str(character?.name);
	const realm = str(obj(character?.realm)?.slug);

	const best = new Map<string, BestRun>();
	for (const entry of Array.isArray(root.best_runs) ? root.best_runs : []) {
		const run = obj(entry);
		const dungeon = obj(run?.dungeon)?.name;
		const level = num(run?.keystone_level);
		if (typeof dungeon !== 'string' || level === null) continue;
		const timerMs = dungeonTimerMs(num(obj(run?.dungeon)?.id), dungeon);
		const rating = num(obj(run?.mythic_rating)?.rating) ?? num(obj(run?.map_rating)?.rating) ?? 0;
		const completed = num(run?.completed_timestamp);
		const self = name
			? (Array.isArray(run?.members) ? run.members : [])
					.map(obj)
					.find((member) => memberIs(member, name.toLowerCase(), realm))
			: undefined;
		const specId = num(obj(self?.specialization)?.id);
		const parsed: BestRun = {
			dungeon: siteDungeonName(dungeon),
			mythic_level: level,
			num_keystone_upgrades: upgradesFor(
				run?.is_completed_within_time === true,
				num(run?.duration),
				timerMs
			),
			score: round1(rating),
			...(completed !== null ? { completedAt: new Date(completed).toISOString() } : {}),
			...(specId !== null ? { specId } : {})
		};
		const previous = best.get(parsed.dungeon);
		if (!previous || parsed.score > previous.score) best.set(parsed.dungeon, parsed);
	}
	const runs = [...best.values()];
	const seasonRating = obj(root.mythic_rating);
	const rating = num(seasonRating?.rating);
	const score = rating ?? runs.reduce((sum, r) => sum + r.score, 0);
	const className =
		runs.map((r) => (r.specId ? specById(r.specId)?.className : undefined)).find(Boolean) ?? null;
	return {
		score: round1(score),
		runs,
		color: ratingColorHex(seasonRating?.color),
		name,
		className
	};
}

export interface CurrentSeason {
	id: number;
	/** When the season opened; null when Battle.net didn't say. */
	startsAt: Date | null;
}

let seasonCache: { region: string; season: CurrentSeason; at: number }[] = [];
const SEASON_CACHE_MS = 60 * 60 * 1000;

/**
 * The current Mythic+ season of a region and its start, cached for an hour
 * per isolate. The start only matters for the season's first week, so a
 * failed read of it leaves it null instead of failing.
 */
export async function currentSeason(
	region: string,
	gameData: GameDataGet,
	now = Date.now()
): Promise<CurrentSeason | null> {
	const cached = seasonCache.find((c) => c.region === region && now - c.at < SEASON_CACHE_MS);
	if (cached) return cached.season;
	const id = parseCurrentSeasonId(await gameData('/data/wow/mythic-keystone/season/index'));
	if (id === null) return null;
	let startsAt: Date | null = null;
	try {
		const start = num(
			obj(await gameData(`/data/wow/mythic-keystone/season/${id}`))?.start_timestamp
		);
		if (start !== null) startsAt = new Date(start);
	} catch {
		// Leave the start unknown.
	}
	const season = { id, startsAt };
	seasonCache = [...seasonCache.filter((c) => c.region !== region), { region, season, at: now }];
	return season;
}

/** Current Mythic+ season id for a region (see currentSeason). */
export async function currentSeasonId(
	region: string,
	gameData: GameDataGet,
	now = Date.now()
): Promise<number | null> {
	return (await currentSeason(region, gameData, now))?.id ?? null;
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
