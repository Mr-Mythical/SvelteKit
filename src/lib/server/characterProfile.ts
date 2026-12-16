/**
 * Character profile data: served from the stored copy when it is recent,
 * otherwise fetched again and stored: summary, gear, raids, score and best
 * runs from Battle.net, and from Raider.IO only what Battle.net lacks (ranks
 * and this week's keys). A fresh fetch also records the character's weekly
 * score rows.
 */
import type { BestRun } from '$lib/calculations/goalPlan';
import { ranksFromRaiderIo, type CharacterRanks } from '$lib/calculations/characterRanks';
import type { WeekRun } from '$lib/calculations/mythicWeek';
import { weekStartFor } from '$lib/calculations/goalPlan';
import { isTitleRegion } from '$lib/calculations/titleCutoff';
import { MAX_REALM_SLUG_LENGTH, realmSlug as slugOf } from '$lib/realm';
import {
	getCharacterSnapshot,
	getCharacterWeeks,
	saveCharacterSnapshot,
	type CharacterKey,
	type StoredSnapshot,
	type UserDb
} from '$lib/db/characterSnapshots';
import { getStoredRuns, saveCharacterLookups } from '$lib/db/characterLookups';
import { getUserDb } from '$lib/db/userDb';
import {
	fetchArmoryProfile,
	fetchRaidProgress,
	type ArmoryProfile,
	type RaidInstanceProgress
} from './armory';
import { lookupCharacterSeason, newerCopy } from './characterRuns';
import { logServerError, logServerWarn } from './logger';
import { fetchRaiderIoExtras } from './raiderioCharacter';
import { canonicalRealmSlug } from './realmSlug';

/**
 * A stored copy younger than this is served without calling the APIs. A score
 * moves a few times a week, and the refresh button is there for the player
 * who just timed a key.
 */
export const FRESH_FOR_MS = 2 * 60 * 60 * 1000;
/**
 * For a crawler the stored copy does for a day. Every fetch costs several API
 * calls and rewrites the character's rows, and a crawler walking the site
 * asks for far more characters than people do.
 */
export const CRAWLER_FRESH_FOR_MS = 24 * 60 * 60 * 1000;
/** The refresh button works once the copy is at least this old. */
export const REFRESH_AFTER_MS = 5 * 60 * 1000;

export interface CharacterProfileData {
	armory: ArmoryProfile;
	score: number;
	runs: BestRun[];
	/** False when Battle.net has no Mythic+ runs for the character this season. */
	hasMythicPlus: boolean;
	/**
	 * True when Battle.net's Mythic+ lookup failed and there was no stored
	 * copy to fall back to: score and runs are unknown, not zero. Such data is
	 * never stored, so the next view asks Battle.net again.
	 */
	mythicPlusUnavailable?: boolean;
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
	/**
	 * True when Battle.net failed: a refresh failed and an older copy is
	 * shown, or, with no copy stored, the Mythic+ part could not be loaded
	 * (`data.mythicPlusUnavailable`).
	 */
	stale: boolean;
	/**
	 * True when the stored copy is shown though it is due for a fetch, which
	 * was left to the page (`deferFetch`).
	 */
	refreshDue: boolean;
	/**
	 * Score change this Mythic+ week; null when there is none yet. `fromReset`
	 * when it counts from the reset itself, else from `since` (the first check
	 * that could tell).
	 */
	week: { gain: number; since: string; fromReset: boolean } | null;
	/** Score at the end of each recorded week, oldest first. */
	history: { weekStart: string; score: number }[];
}

function round1(n: number): number {
	return Math.round(n * 10) / 10;
}

/** Lowercase key from URL parts; null when they can't name a character. */
export function characterKeyFrom(region: string, realm: string, name: string): CharacterKey | null {
	const r = region.toLowerCase();
	if (!isTitleRegion(r)) return null;
	const realmSlug = canonicalRealmSlug(r, slugOf(realm));
	const nameLc = name.trim().toLowerCase();
	if (!realmSlug || realmSlug.length > MAX_REALM_SLUG_LENGTH || !nameLc || nameLc.length > 24) {
		return null;
	}
	return { region: r, realm: realmSlug, name: nameLc };
}

/**
 * Fetch everything again and store it. Null when the character doesn't exist.
 * Throws when Battle.net fails, or when only its Mythic+ lookup fails and a
 * stored copy can be served instead. When the Mythic+ lookup fails with no
 * stored copy, the rest is returned marked `mythicPlusUnavailable` and not
 * stored: a copy saying "no runs" would be served as fresh for hours.
 */
async function fetchAndStore(
	key: CharacterKey,
	stored: StoredSnapshot<CharacterProfileData> | null,
	now: Date,
	db: UserDb
): Promise<CharacterProfileData | null> {
	const [armory, mplus, extras, raids, storedRuns] = await Promise.all([
		fetchArmoryProfile(key.region, key.realm, key.name),
		lookupCharacterSeason(key.region, key.realm, key.name),
		fetchRaiderIoExtras(key.region, key.realm, key.name),
		fetchRaidProgress(key.region, key.realm, key.name),
		getStoredRuns(key, db).catch(() => null)
	]);
	if (!armory) return null;
	if (mplus.result.status === 'error' && stored) {
		throw new Error('Battle.net Mythic+ lookup failed');
	}

	const mplusFailed = mplus.result.status === 'error';
	const profile = mplus.result.status === 'ok' ? mplus.result.profile : null;
	const runs = profile?.runs ?? [];
	const data: CharacterProfileData = {
		armory,
		score: profile?.score ?? 0,
		runs,
		hasMythicPlus: profile !== null,
		...(mplusFailed ? { mythicPlusUnavailable: true } : {}),
		// Raider.IO down: keep the stored copy's (runs from an earlier week are not counted).
		weekRuns: extras?.weekRuns ?? stored?.data.weekRuns ?? [],
		raids,
		ranks: extras
			? ranksFromRaiderIo(
					extras.ranks,
					runs.map((r) => ({ score: r.score, spec: r.specId ? { id: r.specId } : undefined }))
				)
			: (stored?.data.ranks ?? null)
	};
	if (mplusFailed) return data;

	// The page has what Battle.net just returned: a failed write is logged,
	// not shown as Battle.net failing, and the lookups below still run.
	try {
		await saveCharacterSnapshot(key, data, data.score, now, db);
	} catch (error) {
		logServerError('characterProfile', 'could not store the snapshot', error);
	}

	// A copy stored while Battle.net had no runs for the character says nothing.
	const snapshotRuns = stored?.data.hasMythicPlus
		? { runs: stored.data.runs, checkedAt: stored.fetchedAt }
		: null;
	try {
		await saveCharacterLookups(
			[
				{
					key,
					displayName: armory.name,
					className: armory.characterClass ?? null,
					specName: armory.characterClass && armory.activeSpec ? armory.activeSpec : null,
					previous: newerCopy(storedRuns, snapshotRuns),
					profile
				}
			],
			now,
			{ seasonStart: mplus.season?.startsAt ?? null, db }
		);
	} catch (error) {
		logServerError('characterProfile', 'could not record the lookup', error);
	}
	return data;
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
		/** How old a stored copy may be before it is fetched again; FRESH_FOR_MS when left out. */
		freshForMs?: number;
		/**
		 * Serve a stored copy that is due for a fetch as it is, marked
		 * `refreshDue`: the page shows it at once and asks for the fetch itself.
		 * Without a stored copy the fetch happens here, as there is nothing to show.
		 */
		deferFetch?: boolean;
		/** Share one database connection with the caller's other queries. */
		db?: UserDb;
		now?: Date;
	} = {}
): Promise<CharacterProfile | null> {
	const now = opts.now ?? new Date();
	const db = opts.db ?? getUserDb();
	// Read together: one wait. The weeks are read again after a fetch, which
	// writes this week's.
	const [stored, storedWeeks] = await Promise.all([
		getCharacterSnapshot<CharacterProfileData>(key, db),
		getCharacterWeeks(key, db)
	]);
	let fetched = false;
	const age = stored ? now.getTime() - stored.fetchedAt.getTime() : Infinity;
	const due =
		!opts.storedOnly &&
		(opts.refresh ? age >= REFRESH_AFTER_MS : age >= (opts.freshForMs ?? FRESH_FOR_MS));
	const refreshDue = due && stored !== null && opts.deferFetch === true;
	const wantsFetch = due && !refreshDue;

	let data = stored?.data ?? null;
	let fetchedAt = stored?.fetchedAt ?? now;
	let stale = false;

	if (wantsFetch) {
		try {
			const fresh = await fetchAndStore(key, stored, now, db);
			if (!fresh) return null;
			data = fresh;
			fetchedAt = now;
			// Nothing was written when the Mythic+ part failed.
			fetched = !fresh.mythicPlusUnavailable;
			stale = fresh.mythicPlusUnavailable === true;
		} catch (error) {
			if (!stored) throw error;
			logServerWarn('characterProfile', 'refresh failed, serving stored copy', error);
			stale = true;
		}
	}
	if (!data) return null;

	// A failed re-read must not cost the fresh data the visitor waited for: the
	// weeks read before the fetch only lack what the fetch just wrote.
	const weeks = fetched
		? await getCharacterWeeks(key, db).catch((error) => {
				logServerError('characterProfile', 'could not read the weeks again', error);
				return storedWeeks;
			})
		: storedWeeks;
	const currentWeek = weekStartFor(key.region, now).getTime();
	const thisWeek = weeks.find((w) => w.weekStart.getTime() === currentWeek);
	const week =
		thisWeek && thisWeek.endScore !== thisWeek.baselineScore
			? {
					gain: round1(thisWeek.endScore - thisWeek.baselineScore),
					since: thisWeek.baselineAt.toISOString(),
					fromReset: thisWeek.baselineAt.getTime() === currentWeek
				}
			: null;

	return {
		key,
		data,
		fetchedAt: fetchedAt.toISOString(),
		stale,
		refreshDue,
		week,
		history: weeks
			.slice()
			.reverse()
			.map((w) => ({ weekStart: w.weekStart.toISOString(), score: round1(w.endScore) }))
	};
}
