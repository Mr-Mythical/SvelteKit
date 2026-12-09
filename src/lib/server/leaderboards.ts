/**
 * Blizzard Mythic+ leaderboards (Game Data API). Each connected realm has one
 * leaderboard per dungeon per week with its top runs and the members of each.
 * The collector walks every connected realm of a region to find characters.
 */
import { getOrRefreshBlizzardAccessToken } from '$lib/auth/blizzardTokenCache';
import { fetchWithRateLimit } from './scoreSources';

export interface LeaderboardMember {
	/** Display name as Blizzard returns it. */
	name: string;
	realmSlug: string;
	specId: number | null;
}

export interface LeaderboardRun {
	dungeonId: number;
	keystoneLevel: number;
	durationMs: number;
	completedAt: Date;
	members: LeaderboardMember[];
}

/** Reads one Game Data path (`/data/wow/...`) as JSON; null on 404. */
export type GameDataGet = (path: string) => Promise<unknown | null>;

type Obj = Record<string, unknown>;

function obj(value: unknown): Obj | null {
	return value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : null;
}

function list(value: unknown): unknown[] {
	return Array.isArray(value) ? value : [];
}

function num(value: unknown): number | null {
	return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** `.../connected-realm/1305?namespace=...` → 1305 */
export function parseConnectedRealmIds(json: unknown): number[] {
	const ids = list(obj(json)?.connected_realms)
		.map((entry) => String(obj(entry)?.href ?? '').match(/connected-realm\/(\d+)/)?.[1])
		.filter((id): id is string => Boolean(id))
		.map(Number);
	return [...new Set(ids)].sort((a, b) => a - b);
}

export function parseCurrentPeriod(json: unknown): number | null {
	return num(obj(obj(json)?.current_period)?.id);
}

/** Dungeon ids with a leaderboard on this connected realm. */
export function parseLeaderboardIndex(json: unknown): number[] {
	return list(obj(json)?.current_leaderboards)
		.map((entry) => num(obj(entry)?.id))
		.filter((id): id is number => id !== null);
}

export function parseLeaderboard(json: unknown, dungeonId: number): LeaderboardRun[] {
	const runs: LeaderboardRun[] = [];
	for (const entry of list(obj(json)?.leading_groups)) {
		const group = obj(entry);
		const keystoneLevel = num(group?.keystone_level);
		const durationMs = num(group?.duration);
		const completed = num(group?.completed_timestamp);
		if (keystoneLevel === null || durationMs === null || completed === null) continue;

		const members: LeaderboardMember[] = [];
		for (const raw of list(group?.members)) {
			const member = obj(raw);
			const profile = obj(member?.profile);
			const name = typeof profile?.name === 'string' ? profile.name : null;
			const realmSlug = obj(profile?.realm)?.slug;
			if (!name || typeof realmSlug !== 'string' || !realmSlug) continue;
			members.push({ name, realmSlug, specId: num(obj(member?.specialization)?.id) });
		}
		if (members.length === 0) continue;
		runs.push({
			dungeonId,
			keystoneLevel,
			durationMs: Math.round(durationMs),
			completedAt: new Date(completed),
			members
		});
	}
	return runs;
}

export async function fetchConnectedRealmIds(get: GameDataGet): Promise<number[]> {
	return parseConnectedRealmIds(await get('/data/wow/connected-realm/index'));
}

export async function fetchCurrentPeriod(get: GameDataGet): Promise<number | null> {
	return parseCurrentPeriod(await get('/data/wow/mythic-keystone/period/index'));
}

const leaderboardBase = (connectedRealmId: number) =>
	`/data/wow/connected-realm/${connectedRealmId}/mythic-leaderboard`;

/** Dungeon ids with a leaderboard on one connected realm. */
export async function fetchLeaderboardDungeons(
	get: GameDataGet,
	connectedRealmId: number
): Promise<number[]> {
	return parseLeaderboardIndex(await get(`${leaderboardBase(connectedRealmId)}/index`));
}

/**
 * The runs on one dungeon's leaderboard of one connected realm for one week.
 * On a small region's realm this is about 1 MB and 500 runs.
 */
export async function fetchLeaderboardRuns(
	get: GameDataGet,
	connectedRealmId: number,
	dungeonId: number,
	period: number
): Promise<LeaderboardRun[]> {
	return parseLeaderboard(
		await get(`${leaderboardBase(connectedRealmId)}/${dungeonId}/period/${period}`),
		dungeonId
	);
}

/** All runs on one connected realm's leaderboards for one week. */
export async function fetchRealmRuns(
	get: GameDataGet,
	connectedRealmId: number,
	period: number
): Promise<LeaderboardRun[]> {
	const dungeonIds = await fetchLeaderboardDungeons(get, connectedRealmId);
	const boards = await Promise.all(
		dungeonIds.map((dungeonId) => fetchLeaderboardRuns(get, connectedRealmId, dungeonId, period))
	);
	return boards.flat();
}

/** Game Data reader for a region, with the site's Blizzard client token. */
export function blizzardGameData(region: string): GameDataGet {
	return blizzardReader(region, 'dynamic');
}

/**
 * Reader for one Blizzard API namespace of a region (`dynamic` for game data
 * such as leaderboards, `profile` for characters and guilds). Resolves null on
 * 404 and throws on other errors.
 */
export function blizzardReader(region: string, namespace: 'dynamic' | 'profile'): GameDataGet {
	return async (path) => {
		const token = await getOrRefreshBlizzardAccessToken();
		const sep = path.includes('?') ? '&' : '?';
		const url = `https://${region}.api.blizzard.com${path}${sep}namespace=${namespace}-${region}&locale=en_US`;
		const response = await fetchWithRateLimit(url, {
			headers: { Authorization: `Bearer ${token}` }
		});
		if (response.status === 404) return null;
		if (!response.ok) throw new Error(`Blizzard ${response.status} for ${path}`);
		return response.json();
	};
}
