/**
 * Character profile data: served from the stored copy when it is recent,
 * otherwise fetched from Battle.net (summary, gear) and Raider.IO (score, runs)
 * and stored again.
 */
import type { BestRun } from '$lib/calculations/goalPlan';
import type { CharacterRanks } from '$lib/calculations/characterRanks';
import type { WeekRun } from '$lib/calculations/mythicWeek';
import { weekStartFor } from '$lib/calculations/goalPlan';
import {
	getCharacterSnapshot,
	getCharacterWeeks,
	saveCharacterSnapshot,
	type CharacterKey,
	type UserDb
} from '$lib/db/characterSnapshots';
import {
	fetchArmoryProfile,
	fetchRaidProgress,
	type ArmoryProfile,
	type RaidInstanceProgress
} from './armory';
import { fetchCharacterRuns } from './characterRuns';

/** A stored copy younger than this is served without calling the APIs. */
export const FRESH_FOR_MS = 30 * 60 * 1000;
/** The refresh button works once the copy is at least this old. */
export const REFRESH_AFTER_MS = 5 * 60 * 1000;

export interface CharacterProfileData {
	armory: ArmoryProfile;
	score: number;
	runs: BestRun[];
	/** False when Raider.IO had no Mythic+ data for the character. */
	hasMythicPlus: boolean;
	/** Highest keys this week when stored; copies stored before this field have none. */
	weekRuns?: WeekRun[];
	/** Latest-expansion raid progress; null when Battle.net didn't return it. */
	raids?: RaidInstanceProgress[] | null;
	/** Raider.IO's ranks this season; null when unranked, missing in copies stored before ranks. */
	ranks?: CharacterRanks | null;
}

export interface CharacterProfile {
	key: CharacterKey;
	data: CharacterProfileData;
	fetchedAt: string;
	/** True when a refresh failed and an older copy is shown. */
	stale: boolean;
	/** Score change this Mythic+ week, or null before the first earlier check. */
	week: { gain: number; since: string } | null;
	/** Score at the end of each recorded week, oldest first. */
	history: { weekStart: string; score: number }[];
}

function round1(n: number): number {
	return Math.round(n * 10) / 10;
}

/** Lowercase key from URL parts; null when they can't name a character. */
export function characterKeyFrom(region: string, realm: string, name: string): CharacterKey | null {
	const r = region.toLowerCase();
	if (!['us', 'eu', 'kr', 'tw'].includes(r)) return null;
	const realmSlug = realm.trim().toLowerCase().replace(/\s+/g, '-').replace(/'/g, '');
	const nameLc = name.trim().toLowerCase();
	if (!realmSlug || realmSlug.length > 64 || !nameLc || nameLc.length > 24) return null;
	return { region: r, realm: realmSlug, name: nameLc };
}

async function fetchProfileData(key: CharacterKey): Promise<CharacterProfileData | null> {
	const [armory, runs, raids] = await Promise.all([
		fetchArmoryProfile(key.region, key.realm, key.name),
		fetchCharacterRuns(key.region, key.realm, key.name, { ranks: true }),
		fetchRaidProgress(key.region, key.realm, key.name)
	]);
	if (!armory) return null;
	return {
		armory,
		score: runs?.score ?? 0,
		runs: runs?.runs ?? [],
		hasMythicPlus: runs !== null,
		weekRuns: runs?.weekRuns ?? [],
		raids,
		ranks: runs?.ranks ?? null
	};
}

/**
 * Returns null when the character doesn't exist. Throws when the APIs fail and
 * there is no stored copy to fall back to.
 */
export async function loadCharacterProfile(
	key: CharacterKey,
	opts: {
		refresh?: boolean;
		/** Never call the APIs: serve the stored copy or nothing (share images). */
		storedOnly?: boolean;
		/** Share one database connection with the caller's other queries. */
		db?: UserDb;
		now?: Date;
	} = {}
): Promise<CharacterProfile | null> {
	const now = opts.now ?? new Date();
	const stored = await getCharacterSnapshot<CharacterProfileData>(key, opts.db);
	const age = stored ? now.getTime() - stored.fetchedAt.getTime() : Infinity;
	const wantsFetch =
		!opts.storedOnly && (opts.refresh ? age >= REFRESH_AFTER_MS : age >= FRESH_FOR_MS);

	let data = stored?.data ?? null;
	let fetchedAt = stored?.fetchedAt ?? now;
	let stale = false;

	if (wantsFetch) {
		try {
			const fresh = await fetchProfileData(key);
			if (!fresh) return null;
			await saveCharacterSnapshot(
				key,
				fresh,
				fresh.score,
				stored ? { score: stored.score, fetchedAt: stored.fetchedAt } : null,
				now
			);
			data = fresh;
			fetchedAt = now;
		} catch (error) {
			if (!stored) throw error;
			console.error('[characterProfile] refresh failed, serving stored copy:', error);
			stale = true;
		}
	}
	if (!data) return null;

	const weeks = await getCharacterWeeks(key, opts.db);
	const currentWeek = weekStartFor(key.region, now).getTime();
	const thisWeek = weeks.find((w) => w.weekStart.getTime() === currentWeek);
	const week =
		thisWeek && thisWeek.endScore !== thisWeek.baselineScore
			? {
					gain: round1(thisWeek.endScore - thisWeek.baselineScore),
					since: thisWeek.baselineAt.toISOString()
				}
			: null;

	return {
		key,
		data,
		fetchedAt: fetchedAt.toISOString(),
		stale,
		week,
		history: weeks
			.slice()
			.reverse()
			.map((w) => ({ weekStart: w.weekStart.toISOString(), score: round1(w.endScore) }))
	};
}
