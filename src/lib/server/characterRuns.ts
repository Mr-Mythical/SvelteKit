/**
 * One Raider.IO request for a character's current score and best run per
 * dungeon. Used where the caller needs both (Discord bot, weekly digest).
 */
import type { BestRun } from '$lib/calculations/goalPlan';
import { fetchWithRateLimit } from './scoreSources';

export interface CharacterRuns {
	name: string;
	className: string | null;
	score: number;
	runs: BestRun[];
}

interface RaiderIoProfile {
	name?: string;
	class?: string;
	mythic_plus_best_runs?: {
		dungeon: string;
		mythic_level?: number;
		num_keystone_upgrades?: number;
		score?: number;
	}[];
	mythic_plus_scores_by_season?: { scores?: { all?: number } }[];
}

export function realmSlug(realm: string): string {
	return realm.trim().toLowerCase().replace(/\s+/g, '-').replace(/'/g, '');
}

/** Returns null when the character can't be found or Raider.IO is unavailable. */
export async function fetchCharacterRuns(
	region: string,
	realm: string,
	name: string
): Promise<CharacterRuns | null> {
	const url =
		`https://raider.io/api/v1/characters/profile?region=${encodeURIComponent(region)}` +
		`&realm=${encodeURIComponent(realmSlug(realm))}` +
		`&name=${encodeURIComponent(name.trim())}` +
		`&fields=mythic_plus_best_runs,mythic_plus_scores_by_season:current`;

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
			}))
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
