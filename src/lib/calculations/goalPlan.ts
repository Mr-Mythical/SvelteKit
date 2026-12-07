/**
 * Score-goal planning: given a character's best run per dungeon and a target
 * score, work out which keys to run next.
 */
import { dungeons } from '$lib/types/dungeons';
import { KEYSTONE_SCORING, scoreFormula } from './keystoneCalculations';

export interface BestRun {
	dungeon: string;
	mythic_level: number;
	/** 0 = over time, 1-3 = timed. */
	num_keystone_upgrades: number;
	score: number;
	/** When the key was completed (ISO), from Battle.net; older copies lack it. */
	completedAt?: string;
	/** The spec the character played in it, from Battle.net. */
	specId?: number;
}

export interface PlanStep {
	dungeon: string;
	shortName: string;
	/** Current best level in this dungeon (0 = no run yet). */
	fromLevel: number;
	/** Level to time. */
	toLevel: number;
	/** Score gained over the current best run, rounded to a tenth. */
	gain: number;
}

export interface GoalPlan {
	steps: PlanStep[];
	/** Sum of the best runs the plan started from. */
	baseScore: number;
	/** Score after every step is timed. */
	projectedScore: number;
	/** False when the target is out of reach within the level search cap. */
	reachable: boolean;
}

/**
 * Easiest path to `targetScore`: repeatedly raise the dungeon whose next timed
 * key is the lowest level (ties go to the larger gain), so the plan asks for
 * the lowest possible keys. Steps on the same dungeon are merged, and results
 * are ordered by gain so the most valuable key comes first.
 */
export function planKeysForGoal(runs: BestRun[], targetScore: number): GoalPlan {
	const state = dungeons.map((d) => {
		const run = runs.find((r) => r.dungeon === d.value);
		const level = run?.mythic_level ?? 0;
		return {
			dungeon: d.value,
			shortName: d.short_name,
			fromLevel: level,
			fromScore: run?.score ?? 0,
			level,
			timed: level > 0 && (run?.num_keystone_upgrades ?? 0) >= 1,
			score: run?.score ?? 0
		};
	});

	const baseScore = state.reduce((sum, s) => sum + s.score, 0);
	let total = baseScore;
	let reachable = true;

	while (total < targetScore) {
		let best: { index: number; level: number; gain: number } | null = null;
		for (let i = 0; i < state.length; i++) {
			const s = state[i];
			// An over-time run is improved by timing the same level first.
			let level = s.timed ? s.level + 1 : Math.max(s.level, KEYSTONE_SCORING.MIN_TIMED_LEVEL);
			// Skip levels that wouldn't beat an existing (e.g. over-time, higher) score.
			while (level <= KEYSTONE_SCORING.MAX_LEVEL_SEARCH && scoreFormula(level, 1) <= s.score) {
				level++;
			}
			if (level > KEYSTONE_SCORING.MAX_LEVEL_SEARCH) continue;
			const gain = scoreFormula(level, 1) - s.score;
			if (!best || level < best.level || (level === best.level && gain > best.gain)) {
				best = { index: i, level, gain };
			}
		}
		if (!best) {
			reachable = false;
			break;
		}
		const s = state[best.index];
		s.level = best.level;
		s.timed = true;
		s.score += best.gain;
		total += best.gain;
	}

	const steps = state
		.filter((s) => s.score > s.fromScore)
		.map((s) => ({
			dungeon: s.dungeon,
			shortName: s.shortName,
			fromLevel: s.fromLevel,
			toLevel: s.level,
			gain: Math.round((s.score - s.fromScore) * 10) / 10
		}))
		.sort((a, b) => b.gain - a.gain || a.toLevel - b.toLevel);

	return { steps, baseScore, projectedScore: total, reachable };
}

/**
 * Weekly reset per region as [UTC weekday (0 = Sunday), UTC hour].
 * US Tuesday 15:00, EU Wednesday 04:00, KR/TW Wednesday 23:00.
 */
const WEEKLY_RESET_UTC: Record<string, [number, number]> = {
	us: [2, 15],
	eu: [3, 4],
	kr: [3, 23],
	tw: [3, 23]
};

/** Start of the current Mythic+ week for a region. */
export function weekStartFor(region: string, now: Date = new Date()): Date {
	const [resetDay, resetHour] = WEEKLY_RESET_UTC[region.toLowerCase()] ?? WEEKLY_RESET_UTC.us;
	const start = new Date(
		Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), resetHour)
	);
	const daysBack = (now.getUTCDay() - resetDay + 7) % 7;
	start.setUTCDate(start.getUTCDate() - daysBack);
	if (start.getTime() > now.getTime()) start.setUTCDate(start.getUTCDate() - 7);
	return start;
}
