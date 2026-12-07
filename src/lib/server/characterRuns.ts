/**
 * A character's current score and best run per dungeon, from Battle.net's
 * season profile (see seasonProfile). Used by character pages, the Discord
 * bot, the weekly digest, score goals and team plans. `checkCharacter` also
 * stores the lookup, which keeps the character's weekly score rows.
 */
import type { BestRun } from '$lib/calculations/goalPlan';
import type { RunsCopy } from '$lib/calculations/scoreWeeks';
import { getStoredRuns, saveCharacterLookups } from '$lib/db/characterLookups';
import type { CharacterKey, UserDb } from '$lib/db/characterSnapshots';
import { getUserDb } from '$lib/db/userDb';
import { blizzardReader } from './leaderboards';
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
	/** Battle.net's colour for the score, as #rrggbb. */
	color: string | null;
	runs: BestRun[];
}

export function realmSlug(realm: string): string {
	return realm.trim().toLowerCase().replace(/\s+/g, '-').replace(/'/g, '');
}

export interface SeasonCheck {
	season: CurrentSeason | null;
	result: SeasonLookup;
}

/** The current season's profile of a character; `error` when Battle.net fails. */
const REGIONS = new Set(['us', 'eu', 'kr', 'tw']);

export async function lookupCharacterSeason(
	region: string,
	realm: string,
	name: string
): Promise<SeasonCheck> {
	if (!REGIONS.has(region)) return { season: null, result: { status: 'none' } };
	let season: CurrentSeason | null;
	try {
		season = await currentSeason(region, blizzardReader(region, 'dynamic'));
	} catch {
		return { season: null, result: { status: 'error' } };
	}
	if (!season) return { season: null, result: { status: 'error' } };
	const result = await lookupSeasonProfile(
		blizzardReader(region, 'profile'),
		realmSlug(realm),
		name.trim(),
		season.id
	);
	return { season, result };
}

export function runsFromProfile(profile: SeasonProfile, fallbackName: string): CharacterRuns {
	return {
		name: profile.name ?? fallbackName,
		className: profile.className,
		score: profile.score,
		color: profile.color,
		runs: profile.runs
	};
}

/**
 * Null when the character has no Mythic+ runs this season, can't be found,
 * or Battle.net is unavailable.
 */
export async function fetchCharacterRuns(
	region: string,
	realm: string,
	name: string
): Promise<CharacterRuns | null> {
	const { result } = await lookupCharacterSeason(region, realm, name);
	return result.status === 'ok' ? runsFromProfile(result.profile, name.trim()) : null;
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
	} = {}
): Promise<SeasonLookup> {
	const now = opts.now ?? new Date();
	const db = opts.db ?? getUserDb();
	const [{ season, result }, stored] = await Promise.all([
		lookupCharacterSeason(key.region, key.realm, key.name),
		getStoredRuns(key, db).catch(() => null)
	]);
	if (result.status === 'error') return result;
	const profile = result.status === 'ok' ? result.profile : null;
	try {
		await saveCharacterLookups(
			[
				{
					key,
					displayName: profile?.name ?? opts.displayName ?? key.name,
					className: opts.className ?? profile?.className ?? null,
					specName: opts.specName ?? null,
					previous: newerCopy(stored, opts.previous ?? null),
					profile
				}
			],
			now,
			{ seasonStart: season?.startsAt ?? null, db }
		);
	} catch (error) {
		console.error('[characterRuns] could not store the lookup:', error);
	}
	return result;
}

/**
 * Plan target on the run-sum scale: the official score and the sum of listed
 * runs can differ slightly, so plan for the remaining gap on top of the runs.
 */
export function planTargetFor(runs: BestRun[], currentScore: number, targetScore: number): number {
	const runTotal = runs.reduce((sum, run) => sum + run.score, 0);
	return runTotal + (targetScore - currentScore);
}
