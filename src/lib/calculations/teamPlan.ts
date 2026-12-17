/**
 * Team planning: for a group of characters and one key level, which dungeons
 * add the most Mythic+ score across the group.
 */
import { dungeons } from '$lib/types/dungeons';
import type { BestRun } from './goalPlan';
import { KEYSTONE_SCORING, scoreFormula } from './keystoneCalculations';
import { isRegion } from './regions';
import { round1 } from './util';
import { isRealmSlug } from '$lib/realm';

export const MAX_TEAM_SIZE = 5;

export interface TeamMember {
	region: string;
	realm: string;
	name: string;
	className: string | null;
	score: number;
	runs: BestRun[];
}

export interface TeamDungeonGain {
	dungeon: string;
	shortName: string;
	/** Score each member gains by timing this dungeon at the level, in member order. */
	gains: number[];
	/** Each member's current best level here (0 = none), in member order. */
	currentLevels: number[];
	total: number;
	/** How many members gain anything. */
	gainers: number;
}

/**
 * Gain per dungeon if the whole group times it at `level` (just in time).
 * Sorted by total group gain, then by how many members benefit.
 */
export function teamGainsAtLevel(members: TeamMember[], level: number): TeamDungeonGain[] {
	const timedScore = scoreFormula(level, 1);
	return dungeons
		.map((d) => {
			const best = members.map((m) => m.runs.find((r) => r.dungeon === d.value));
			const gains = best.map((run) => round1(Math.max(0, timedScore - (run?.score ?? 0))));
			return {
				dungeon: d.value,
				shortName: d.short_name,
				gains,
				currentLevels: best.map((run) => run?.mythic_level ?? 0),
				total: round1(gains.reduce((sum, g) => sum + g, 0)),
				gainers: gains.filter((g) => g > 0).length
			};
		})
		.sort((a, b) => b.total - a.total || b.gainers - a.gainers);
}

function median(values: number[]): number {
	const sorted = values.slice().sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * A sensible starting key level: one above the group's typical best key, so
 * most members gain in most dungeons without jumping far past the weakest.
 */
export function suggestTeamLevel(members: TeamMember[]): number {
	const typical = members
		.map((m) => m.runs.map((r) => r.mythic_level).filter((l) => l > 0))
		.filter((levels) => levels.length > 0)
		.map(median);
	if (typical.length === 0) return KEYSTONE_SCORING.MIN_TIMED_LEVEL;
	const level = Math.round(median(typical)) + 1;
	return Math.min(
		KEYSTONE_SCORING.MAX_LEVEL_SEARCH,
		Math.max(KEYSTONE_SCORING.MIN_TIMED_LEVEL, level)
	);
}

/** `region:realm-slug:name`, the form used in share links and the API. */
export function memberKey(member: { region: string; realm: string; name: string }): string {
	return `${member.region}:${member.realm}:${member.name}`.toLowerCase();
}

/**
 * A member key's parts, or null when it can't name a character. The realm is
 * any slug-shaped text, accents included: seven EU realms keep theirs
 * ("chants-éternels").
 */
export function parseMemberKey(
	raw: string
): { region: string; realm: string; name: string } | null {
	// NFC so an accent typed as a separate combining mark still counts as a letter.
	const parts = raw.normalize('NFC').trim().toLowerCase().split(':');
	if (parts.length !== 3) return null;
	const [region, realm, name] = parts;
	if (!isRegion(region)) return null;
	if (!isRealmSlug(realm)) return null;
	// Character names are letters only, including accented ones.
	if (!/^\p{L}{2,12}$/u.test(name)) return null;
	return { region, realm, name };
}
