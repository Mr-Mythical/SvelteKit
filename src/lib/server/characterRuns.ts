/**
 * One Raider.IO request for a character's current score, best run per
 * dungeon and highest keys this week, and on request their ranks. Used where
 * the caller needs the runs (character pages, Discord bot, weekly digest,
 * team plans).
 */
import type { BestRun } from '$lib/calculations/goalPlan';
import type { WeekRun } from '$lib/calculations/mythicWeek';
import {
	ranksFromRaiderIo,
	type CharacterRanks,
	type RaiderIoRank
} from '$lib/calculations/characterRanks';
import { fetchWithRateLimit } from './scoreSources';

export interface CharacterRuns {
	name: string;
	className: string | null;
	score: number;
	runs: BestRun[];
	/** Highest keys this week (Raider.IO lists up to 10). */
	weekRuns: WeekRun[];
	/** Raider.IO's ranks when asked for; null when the character has none. */
	ranks?: CharacterRanks | null;
}

interface RaiderIoWeekRun {
	dungeon?: string;
	short_name?: string;
	mythic_level?: number;
	num_keystone_upgrades?: number;
	completed_at?: string;
}

interface RaiderIoProfile {
	name?: string;
	class?: string;
	mythic_plus_best_runs?: {
		dungeon: string;
		mythic_level?: number;
		num_keystone_upgrades?: number;
		score?: number;
		/** The spec the key was timed as. */
		spec?: { id?: number; name?: string };
	}[];
	mythic_plus_scores_by_season?: { scores?: { all?: number } }[];
	mythic_plus_weekly_highest_level_runs?: RaiderIoWeekRun[];
	mythic_plus_ranks?: Record<string, RaiderIoRank>;
}

function weekRunsFrom(runs: RaiderIoWeekRun[] | undefined): WeekRun[] {
	return (runs ?? []).flatMap((run) =>
		run.dungeon && run.completed_at && typeof run.mythic_level === 'number'
			? [
					{
						dungeon: run.dungeon,
						shortName: run.short_name ?? run.dungeon,
						level: run.mythic_level,
						upgrades: run.num_keystone_upgrades ?? 0,
						completedAt: run.completed_at
					}
				]
			: []
	);
}

export function realmSlug(realm: string): string {
	return realm.trim().toLowerCase().replace(/\s+/g, '-').replace(/'/g, '');
}

/**
 * Returns null when the character can't be found or Raider.IO is unavailable.
 * `ranks` also asks for the character's ranks, in the same request.
 */
export async function fetchCharacterRuns(
	region: string,
	realm: string,
	name: string,
	opts: { ranks?: boolean } = {}
): Promise<CharacterRuns | null> {
	const fields = [
		'mythic_plus_best_runs',
		'mythic_plus_scores_by_season:current',
		'mythic_plus_weekly_highest_level_runs',
		...(opts.ranks ? ['mythic_plus_ranks'] : [])
	];
	const url =
		`https://raider.io/api/v1/characters/profile?region=${encodeURIComponent(region)}` +
		`&realm=${encodeURIComponent(realmSlug(realm))}` +
		`&name=${encodeURIComponent(name.trim())}` +
		`&fields=${fields.join(',')}`;

	try {
		const response = await fetchWithRateLimit(url, undefined, { timeoutMs: 6000 });
		if (!response.ok) return null;
		const data = (await response.json()) as RaiderIoProfile;
		const score = data.mythic_plus_scores_by_season?.[0]?.scores?.all;
		if (typeof score !== 'number') return null;
		return {
			name: data.name ?? name,
			className: data.class ?? null,
			score: Math.round(score * 10) / 10,
			runs: (data.mythic_plus_best_runs ?? []).map((run) => ({
				dungeon: run.dungeon,
				mythic_level: run.mythic_level ?? 0,
				num_keystone_upgrades: run.num_keystone_upgrades ?? 0,
				score: run.score ?? 0
			})),
			weekRuns: weekRunsFrom(data.mythic_plus_weekly_highest_level_runs),
			...(opts.ranks
				? { ranks: ranksFromRaiderIo(data.mythic_plus_ranks, data.mythic_plus_best_runs) }
				: {})
		};
	} catch {
		return null;
	}
}

/**
 * Plan target on the run-sum scale: the official score and the sum of listed
 * runs can differ slightly, so plan for the remaining gap on top of the runs.
 */
export function planTargetFor(runs: BestRun[], currentScore: number, targetScore: number): number {
	const runTotal = runs.reduce((sum, run) => sum + run.score, 0);
	return runTotal + (targetScore - currentScore);
}
