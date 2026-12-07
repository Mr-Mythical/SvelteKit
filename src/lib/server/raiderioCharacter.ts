/**
 * The two things a character page needs that Battle.net doesn't offer, in one
 * Raider.IO request: the character's ranks, and every key it ran this week
 * (Battle.net lists only the best run per dungeon, too few for Great Vault
 * slots). Score and best runs come from Battle.net.
 */
import type { RaiderIoRank } from '$lib/calculations/characterRanks';
import type { WeekRun } from '$lib/calculations/mythicWeek';
import { fetchWithRateLimit } from './scoreSources';
import { realmSlug } from './characterRuns';

export interface RaiderIoExtras {
	/** Raider.IO's `mythic_plus_ranks`; null when it sent none. */
	ranks: Record<string, RaiderIoRank> | null;
	/** Highest keys this week (Raider.IO lists up to 10). */
	weekRuns: WeekRun[];
}

interface RaiderIoWeekRun {
	dungeon?: string;
	short_name?: string;
	mythic_level?: number;
	num_keystone_upgrades?: number;
	completed_at?: string;
}

interface RaiderIoProfile {
	mythic_plus_weekly_highest_level_runs?: RaiderIoWeekRun[];
	mythic_plus_ranks?: Record<string, RaiderIoRank>;
}

export function weekRunsFrom(runs: RaiderIoWeekRun[] | undefined): WeekRun[] {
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

/** Null when Raider.IO doesn't know the character or doesn't answer. */
export async function fetchRaiderIoExtras(
	region: string,
	realm: string,
	name: string
): Promise<RaiderIoExtras | null> {
	const url =
		`https://raider.io/api/v1/characters/profile?region=${encodeURIComponent(region)}` +
		`&realm=${encodeURIComponent(realmSlug(realm))}` +
		`&name=${encodeURIComponent(name.trim())}` +
		`&fields=mythic_plus_ranks,mythic_plus_weekly_highest_level_runs`;
	try {
		const response = await fetchWithRateLimit(url, undefined, { timeoutMs: 6000 });
		if (!response.ok) return null;
		const data = (await response.json()) as RaiderIoProfile;
		return {
			ranks: data.mythic_plus_ranks ?? null,
			weekRuns: weekRunsFrom(data.mythic_plus_weekly_highest_level_runs)
		};
	} catch {
		return null;
	}
}
