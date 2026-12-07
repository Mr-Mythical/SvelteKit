/**
 * A character's score at a weekly reset, worked out from its best runs
 * instead of from when we happened to look: a best run completed before the
 * reset already counted then, and a dungeon improved since takes its value
 * at the reset from an earlier stored copy of the runs. So "this week" starts
 * at the reset as long as some check saw the dungeon before it was improved,
 * and last week's total ends exactly at the reset. Pure, for tests.
 */
import type { BestRun } from './goalPlan';
import { weekStartFor } from './goalPlan';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** An earlier stored copy of a character's best runs. */
export interface RunsCopy {
	runs: BestRun[];
	/** When it was looked up. */
	checkedAt: Date;
}

export interface ScoreAtReset {
	score: number;
	/**
	 * The reset when the score is exact. When a dungeon improved since the
	 * reset took its value from a copy looked up before the reset, that
	 * check's time: gains between it and the reset may be counted too.
	 */
	since: Date;
}

const time = (iso: string | undefined) => (iso ? Date.parse(iso) : NaN);
const dungeonKey = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

function round1(n: number): number {
	return Math.round(n * 10) / 10;
}

/**
 * Runs of an earlier copy that belong to this season. A copy from before the
 * season counts as an empty one taken at its start: no run counted yet then.
 */
function thisSeason(copy: RunsCopy, seasonStart: Date | null): RunsCopy {
	if (!seasonStart) return copy;
	const start = seasonStart.getTime();
	if (copy.checkedAt.getTime() < start) return { runs: [], checkedAt: seasonStart };
	return { ...copy, runs: copy.runs.filter((r) => !(time(r.completedAt) < start)) };
}

/**
 * The score at `reset`, or null when a dungeon improved since the reset has
 * no earlier copy that saw it before then.
 */
export function scoreAtReset(
	reset: Date,
	current: { score: number; runs: BestRun[] },
	previous: RunsCopy | null,
	seasonStart: Date | null = null
): ScoreAtReset | null {
	const resetMs = reset.getTime();
	// A week that starts with the season starts from nothing.
	if (seasonStart && resetMs <= seasonStart.getTime()) return { score: 0, since: reset };

	const copy = previous ? thisSeason(previous, seasonStart) : null;
	const copyMs = copy?.checkedAt.getTime() ?? NaN;
	const before = new Map((copy?.runs ?? []).map((r) => [dungeonKey(r.dungeon), r]));

	let gain = 0;
	let since = resetMs;
	for (const run of current.runs) {
		const done = time(run.completedAt);
		if (done < resetMs) continue;
		if (Number.isNaN(done) || !copy) return null;
		const old = before.get(dungeonKey(run.dungeon));
		if (old) {
			// A run in a copy without times was done by the time of that check.
			const oldDone = old.completedAt ? time(old.completedAt) : copyMs;
			if (!(oldDone < resetMs)) return null;
			gain += run.score - old.score;
		} else {
			gain += run.score;
		}
		if (copyMs < resetMs) since = Math.min(since, copyMs);
	}
	return { score: round1(current.score - gain), since: new Date(since) };
}

export interface WeekRows {
	/** This week's row: the baseline holds from the first check of the week. */
	thisWeek: { weekStart: Date; baselineScore: number; baselineAt: Date; endScore: number };
	/** On the first check after a reset: last week's final score, the score at the reset. */
	lastWeekEnd: { weekStart: Date; endScore: number } | null;
}

/**
 * The weekly rows a lookup writes. Without a score at the reset (a dungeon
 * improved before any check saw it), this week counts from this check.
 */
export function weekRowsFor(
	region: string,
	now: Date,
	current: { score: number; runs: BestRun[] },
	previous: RunsCopy | null,
	seasonStart: Date | null = null
): WeekRows {
	const weekStart = weekStartFor(region, now);
	const atReset = scoreAtReset(weekStart, current, previous, seasonStart);
	// Last week belongs to the previous season when this one opened at the reset.
	const seasonOpened = seasonStart !== null && weekStart.getTime() <= seasonStart.getTime();
	const firstSinceReset =
		!seasonOpened && (!previous || previous.checkedAt.getTime() < weekStart.getTime());
	return {
		thisWeek: {
			weekStart,
			baselineScore: atReset?.score ?? current.score,
			baselineAt: atReset?.since ?? now,
			endScore: current.score
		},
		lastWeekEnd:
			firstSinceReset && atReset
				? { weekStart: new Date(weekStart.getTime() - WEEK_MS), endScore: atReset.score }
				: null
	};
}
