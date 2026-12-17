/**
 * A character's current score and best run per dungeon, from Battle.net's
 * season profile (see seasonProfile). Used by character pages, the Discord
 * bot, the weekly digest, score goals and team plans. `checkCharacter` also
 * stores the lookup, which keeps the character's weekly score rows.
 */
import type { BestRun } from '$lib/calculations/goalPlan';
import type { RunsCopy } from '$lib/calculations/scoreWeeks';
import { isTitleRegion } from '$lib/calculations/titleCutoff';
import { realmSlug } from '$lib/realm';
import { getStoredRuns, saveCharacterLookups } from '$lib/db/characterLookups';
import type { CharacterKey } from '$lib/db/characterSnapshots';
import { getUserDb, type UserDb } from '$lib/db/userDb';
import { blizzardReader } from './leaderboards';
import { logServerError } from './logger';
import {
	currentSeason,
	lookupSeasonProfile,
	type CurrentSeason,
	type SeasonLookup,
	type SeasonProfile
} from './seasonProfile';

export interface CharacterRuns {
	name: string;
	className: string | null;
	score: number;
	runs: BestRun[];
}

// Kept here for the modules that already import it from this file.
export { realmSlug };

export interface SeasonCheck {
	season: CurrentSeason | null;
	result: SeasonLookup;
}

export interface LookupOptions {
	/**
	 * Caps Battle.net's retries after a 429 or 503 (see blizzardReader). A
	 * batch job that counts its subrequests passes 0, so each request is one
	 * subrequest, and tries the character again on a later call.
	 */
	maxRetries?: number;
}

function readerOptions(options: LookupOptions): { maxRetries?: number } {
	return options.maxRetries === undefined ? {} : { maxRetries: options.maxRetries };
}

/** The current season's profile of a character; `error` when Battle.net fails. */
export async function lookupCharacterSeason(
	region: string,
	realm: string,
	name: string,
	options: LookupOptions = {}
): Promise<SeasonCheck> {
	if (!isTitleRegion(region)) return { season: null, result: { status: 'none' } };
	let season: CurrentSeason | null;
	try {
		season = await currentSeason(region, blizzardReader(region, 'dynamic', readerOptions(options)));
	} catch {
		return { season: null, result: { status: 'error' } };
	}
	if (!season) return { season: null, result: { status: 'error' } };
	const result = await lookupSeasonProfile(
		blizzardReader(region, 'profile', readerOptions(options)),
		realmSlug(realm),
		name.trim(),
		season.id
	);
	return { season, result };
}

export interface CharacterSummary {
	/** The name as Battle.net writes it. */
	name: string;
	className: string | null;
}

/**
 * Battle.net's summary of a character: whether it exists, and its name and
 * class. Null when there is no such character (or its profile is hidden);
 * throws when Battle.net fails.
 */
export async function lookupCharacterSummary(
	region: string,
	realm: string,
	name: string,
	options: LookupOptions = {}
): Promise<CharacterSummary | null> {
	if (!isTitleRegion(region)) return null;
	const realmPart = encodeURIComponent(realmSlug(realm));
	const namePart = encodeURIComponent(name.trim().toLowerCase());
	const read = blizzardReader(region, 'profile', readerOptions(options));
	const json = await read(`/profile/wow/character/${realmPart}/${namePart}`);
	if (!json || typeof json !== 'object') return null;
	const root = json as { name?: unknown; character_class?: { name?: unknown } };
	return {
		name: typeof root.name === 'string' && root.name ? root.name : name.trim(),
		className: typeof root.character_class?.name === 'string' ? root.character_class.name : null
	};
}

/** A character Battle.net has, with no Mythic+ runs this season: score 0. */
export function emptyProfile(summary: CharacterSummary): SeasonProfile {
	return { score: 0, runs: [], name: summary.name, className: summary.className };
}

export function runsFromProfile(profile: SeasonProfile, fallbackName: string): CharacterRuns {
	return {
		name: profile.name ?? fallbackName,
		className: profile.className,
		score: profile.score,
		runs: profile.runs
	};
}

/**
 * A character's score and best runs this season, telling apart a character
 * Battle.net does not have (`none`) from a Battle.net failure (`error`), so a
 * caller can say "try again" instead of "not found". A character with no runs
 * this season (every character, early in a season) has score 0 and no runs.
 */
export async function lookupCharacterRuns(
	region: string,
	realm: string,
	name: string
): Promise<{ status: 'ok'; character: CharacterRuns } | { status: 'none' } | { status: 'error' }> {
	const { result } = await lookupCharacterSeason(region, realm, name);
	if (result.status === 'ok') {
		return { status: 'ok', character: runsFromProfile(result.profile, name.trim()) };
	}
	if (result.status === 'error') return { status: 'error' };
	let summary: CharacterSummary | null;
	try {
		summary = await lookupCharacterSummary(region, realm, name);
	} catch {
		return { status: 'error' };
	}
	if (!summary) return { status: 'none' };
	return { status: 'ok', character: runsFromProfile(emptyProfile(summary), name.trim()) };
}

/**
 * Like lookupCharacterRuns, for callers that treat both kinds of miss alike:
 * null when there is no such character or Battle.net is unavailable.
 */
export async function fetchCharacterRuns(
	region: string,
	realm: string,
	name: string
): Promise<CharacterRuns | null> {
	const found = await lookupCharacterRuns(region, realm, name);
	return found.status === 'ok' ? found.character : null;
}

/** The newer of two stored copies of a character's runs. */
export function newerCopy(a: RunsCopy | null, b: RunsCopy | null): RunsCopy | null {
	if (!a || !b) return a ?? b;
	return a.checkedAt.getTime() >= b.checkedAt.getTime() ? a : b;
}

/**
 * Look a character up and store the result, which also writes its weekly
 * score rows. `previous` adds a stored copy of the runs kept elsewhere (a
 * character page snapshot); the newer copy is used. A failed store is
 * logged, not thrown: the lookup itself still answers.
 *
 * A character with no runs this season answers `ok` with score 0 and no
 * runs, once Battle.net confirms the character exists; it is stored with
 * no score, as guild lookups store it. `none` means there is no such
 * character, and nothing is stored, so a misspelt name isn't kept.
 * `maxRetries` is passed to every Battle.net read (see LookupOptions).
 */
export async function checkCharacter(
	key: CharacterKey,
	opts: {
		displayName?: string;
		className?: string | null;
		specName?: string | null;
		previous?: RunsCopy | null;
		db?: UserDb;
		now?: Date;
	} & LookupOptions = {}
): Promise<SeasonLookup> {
	const now = opts.now ?? new Date();
	const db = opts.db ?? getUserDb();
	const lookupOptions: LookupOptions = { maxRetries: opts.maxRetries };
	const [{ season, result }, stored] = await Promise.all([
		lookupCharacterSeason(key.region, key.realm, key.name, lookupOptions),
		getStoredRuns(key, db).catch(() => null)
	]);
	if (result.status === 'error') return result;
	const profile = result.status === 'ok' ? result.profile : null;
	let summary: CharacterSummary | null = null;
	if (!profile) {
		try {
			summary = await lookupCharacterSummary(key.region, key.realm, key.name, lookupOptions);
		} catch {
			return { status: 'error' };
		}
		if (!summary) return { status: 'none' };
	}
	try {
		await saveCharacterLookups(
			[
				{
					key,
					displayName: profile?.name ?? summary?.name ?? opts.displayName ?? key.name,
					className: opts.className ?? profile?.className ?? summary?.className ?? null,
					specName: opts.specName ?? null,
					previous: newerCopy(stored, opts.previous ?? null),
					profile
				}
			],
			now,
			{ seasonStart: season?.startsAt ?? null, db }
		);
	} catch (error) {
		logServerError('characterRuns', 'could not store the lookup', error);
	}
	return profile ? result : { status: 'ok', profile: emptyProfile(summary!) };
}

/**
 * Plan target on the run-sum scale: the official score and the sum of listed
 * runs can differ slightly, so plan for the remaining gap on top of the runs.
 */
export function planTargetFor(runs: BestRun[], currentScore: number, targetScore: number): number {
	const runTotal = runs.reduce((sum, run) => sum + run.score, 0);
	return runTotal + (targetScore - currentScore);
}
