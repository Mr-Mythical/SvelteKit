/**
 * The signed-in home page: a character's week at a glance. Score and its
 * change since the reset, keys this week and Great Vault slots, the goal or
 * next achievement with the keys that reach it, and the distance to the
 * season title. Pure; the server gathers the data.
 */
import { planKeysForGoal, weekStartFor, type BestRun, type PlanStep } from './goalPlan';
import { nextResetFor, weekProgress, type WeekProgress, type WeekRun } from './mythicWeek';
import {
	nextTarget,
	titleOutlook,
	type CutoffTrend,
	type SeasonCutoffs,
	type TitleOutlook
} from './titleCutoff';
import { nextMilestone } from './characterProfile';

export const NEXT_KEYS_SHOWN = 3;

export interface DashboardWeek extends WeekProgress {
	/** ISO. */
	nextReset: string;
}

export interface DashboardGoal {
	target: number;
	/** Score when the goal was set. */
	start: number;
	/** 0 to 1, from the score when it was set to the target. */
	progress: number;
	achieved: boolean;
}

export interface DashboardTarget {
	label: string;
	score: number;
	/** The player's own goal rather than the next achievement. */
	goal: boolean;
}

export interface MainSummary {
	score: number;
	/** Score gained since the reset; null before the first check this week. */
	weekGain: number | null;
	hasMythicPlus: boolean;
	week: DashboardWeek;
	goal: DashboardGoal | null;
	target: DashboardTarget;
	/** The most valuable keys on the way to the target, at most three. */
	nextKeys: PlanStep[];
	/** How many keys the whole plan takes. */
	planKeys: number;
	/** False when the target is beyond the levels the planner covers. */
	reachable: boolean;
	title: TitleOutlook | null;
}

export interface SummaryInput {
	region: string;
	score: number;
	runs: BestRun[];
	weekRuns: WeekRun[];
	hasMythicPlus: boolean;
	weekGain: number | null;
	goal: { targetScore: number; startScore: number; achievedAt: string | null } | null;
	cutoffs: SeasonCutoffs | null;
	trend: CutoffTrend | null;
	now: Date;
}

export function summarizeMain(input: SummaryInput): MainSummary {
	const { region, score, runs, cutoffs, trend, now } = input;

	const week: DashboardWeek = {
		...weekProgress(input.weekRuns, weekStartFor(region, now)),
		nextReset: nextResetFor(region, now).toISOString()
	};

	let goal: DashboardGoal | null = null;
	if (input.goal) {
		const { targetScore, startScore } = input.goal;
		const span = targetScore - startScore;
		const achieved = input.goal.achievedAt !== null || score >= targetScore;
		goal = {
			target: targetScore,
			start: startScore,
			progress: achieved || span <= 0 ? 1 : Math.min(1, Math.max(0, (score - startScore) / span)),
			achieved
		};
	}

	const next = nextTarget(score, cutoffs, trend);
	const target: DashboardTarget =
		goal && !goal.achieved
			? { label: 'Your goal', score: goal.target, goal: true }
			: next
				? { ...next, goal: false }
				: {
						label: `${nextMilestone(score).toLocaleString('en-US')} score`,
						score: nextMilestone(score),
						goal: false
					};

	// Plan on the run-sum scale: listed runs and the official score can differ slightly.
	const runTotal = runs.reduce((sum, run) => sum + run.score, 0);
	const plan = planKeysForGoal(runs, runTotal + (target.score - score));

	return {
		score,
		weekGain: input.weekGain,
		hasMythicPlus: input.hasMythicPlus,
		week,
		goal,
		target,
		nextKeys: plan.steps.slice(0, NEXT_KEYS_SHOWN),
		planKeys: plan.steps.length,
		reachable: plan.reachable,
		title: trend ? titleOutlook(score, trend) : null
	};
}
