import { describe, expect, it } from 'vitest';
import { scoreAtReset, weekRowsFor, type RunsCopy } from '../scoreWeeks';
import type { BestRun } from '../goalPlan';

// EU resets on Wednesday 04:00 UTC.
const reset = new Date('2026-12-02T04:00:00Z');
const hoursFromReset = (h: number) => new Date(reset.getTime() + h * 3600_000);

const run = (dungeon: string, score: number, completedAt?: Date): BestRun => ({
	dungeon,
	mythic_level: 10,
	num_keystone_upgrades: 1,
	score,
	...(completedAt ? { completedAt: completedAt.toISOString() } : {})
});

const copy = (checkedAt: Date, runs: BestRun[]): RunsCopy => ({ checkedAt, runs });

describe('scoreAtReset', () => {
	it('is the current score when every best run is from before the reset', () => {
		const current = {
			score: 600,
			runs: [run('A', 300, hoursFromReset(-30)), run('B', 300, hoursFromReset(-2))]
		};
		expect(scoreAtReset(reset, current, null)).toEqual({ score: 600, since: reset });
	});

	it('takes an improved dungeon’s value from a copy that saw it after the reset', () => {
		const current = {
			score: 640,
			runs: [run('A', 340, hoursFromReset(20)), run('B', 300, hoursFromReset(-2))]
		};
		const earlier = copy(hoursFromReset(1), [
			run('A', 300, hoursFromReset(-30)),
			run('B', 300, hoursFromReset(-2))
		]);
		expect(scoreAtReset(reset, current, earlier)).toEqual({ score: 600, since: reset });
	});

	it('uses a copy from before the reset, and says the gain counts from that check', () => {
		const current = {
			score: 640,
			runs: [run('A', 340, hoursFromReset(20)), run('B', 300, hoursFromReset(-2))]
		};
		// B improved between this check and the reset: the copy still has its old run, but B's
		// current best is from before the reset, so it is counted exactly.
		const earlier = copy(hoursFromReset(-6), [
			run('A', 300, hoursFromReset(-30)),
			run('B', 280, hoursFromReset(-40))
		]);
		expect(scoreAtReset(reset, current, earlier)).toEqual({
			score: 600,
			since: hoursFromReset(-6)
		});
	});

	it('counts a first run in a dungeon in full', () => {
		const current = {
			score: 900,
			runs: [
				run('A', 300, hoursFromReset(-30)),
				run('C', 300, hoursFromReset(5)),
				run('B', 300, hoursFromReset(-2))
			]
		};
		const earlier = copy(hoursFromReset(1), [
			run('A', 300, hoursFromReset(-30)),
			run('B', 300, hoursFromReset(-2))
		]);
		expect(scoreAtReset(reset, current, earlier)?.score).toBe(600);
	});

	it('reads runs from copies stored without times by when the copy was checked', () => {
		const current = {
			score: 640,
			runs: [run('A', 340, hoursFromReset(20)), run('B', 300, hoursFromReset(-2))]
		};
		expect(
			scoreAtReset(reset, current, copy(hoursFromReset(-3), [run('A', 300), run('B', 300)]))?.score
		).toBe(600);
		// Checked after the reset, a run without a time may be from this week: unknown.
		expect(
			scoreAtReset(reset, current, copy(hoursFromReset(2), [run('A', 300), run('B', 300)]))
		).toBeNull();
	});

	it('is unknown when no copy saw an improved dungeon before it improved', () => {
		const current = { score: 640, runs: [run('A', 340, hoursFromReset(20))] };
		expect(scoreAtReset(reset, current, null)).toBeNull();
		expect(
			scoreAtReset(reset, current, copy(hoursFromReset(21), [run('A', 340, hoursFromReset(20))]))
		).toBeNull();
		// A best run without a time can't be placed either.
		expect(
			scoreAtReset(reset, { score: 300, runs: [run('A', 300)] }, copy(hoursFromReset(-1), []))
		).toBeNull();
	});

	it('matches dungeons however their names are written', () => {
		const current = { score: 340, runs: [run("Kings' Rest", 340, hoursFromReset(20))] };
		const earlier = copy(hoursFromReset(1), [run('KINGS REST', 300, hoursFromReset(-30))]);
		expect(scoreAtReset(reset, current, earlier)?.score).toBe(300);
	});

	it('starts a new season from zero and ignores runs from the last one', () => {
		const current = { score: 340, runs: [run('A', 340, hoursFromReset(20))] };
		const lastSeason = copy(hoursFromReset(-50), [run('A', 500, hoursFromReset(-100))]);
		expect(scoreAtReset(reset, current, lastSeason, reset)).toEqual({ score: 0, since: reset });
		// A week later, a copy from the old season counts as empty at the season start.
		const nextReset = hoursFromReset(7 * 24);
		const later = {
			score: 640,
			runs: [run('A', 340, hoursFromReset(20)), run('B', 300, hoursFromReset(7 * 24 + 5))]
		};
		expect(scoreAtReset(nextReset, later, lastSeason, reset)).toEqual({ score: 340, since: reset });
		// Runs from before the season start in a copy taken during the season are dropped too.
		const mixed = copy(hoursFromReset(30), [
			run('A', 340, hoursFromReset(20)),
			run('B', 500, hoursFromReset(-100))
		]);
		expect(scoreAtReset(nextReset, later, mixed, reset)).toEqual({
			score: 340,
			since: hoursFromReset(30)
		});
	});
});

describe('weekRowsFor', () => {
	const now = hoursFromReset(30);
	const current = {
		score: 640,
		runs: [run('A', 340, hoursFromReset(20)), run('B', 300, hoursFromReset(-2))]
	};

	it('starts the week at the reset and closes last week on the first check after it', () => {
		const earlier = copy(hoursFromReset(-6), [
			run('A', 300, hoursFromReset(-30)),
			run('B', 280, hoursFromReset(-40))
		]);
		expect(weekRowsFor('eu', now, current, earlier)).toEqual({
			thisWeek: {
				weekStart: reset,
				baselineScore: 600,
				baselineAt: hoursFromReset(-6),
				endScore: 640
			},
			lastWeekEnd: { weekStart: hoursFromReset(-7 * 24), endScore: 600 }
		});
	});

	it('leaves last week alone on later checks in the week', () => {
		const earlier = copy(hoursFromReset(1), [
			run('A', 300, hoursFromReset(-30)),
			run('B', 300, hoursFromReset(-2))
		]);
		const rows = weekRowsFor('eu', now, current, earlier);
		expect(rows.thisWeek).toMatchObject({ baselineScore: 600, baselineAt: reset });
		expect(rows.lastWeekEnd).toBeNull();
	});

	it('counts from this check when the score at the reset is unknown', () => {
		expect(weekRowsFor('eu', now, current, null)).toEqual({
			thisWeek: { weekStart: reset, baselineScore: 640, baselineAt: now, endScore: 640 },
			lastWeekEnd: null
		});
	});

	it('never closes last week with a new season’s zero', () => {
		const rows = weekRowsFor('eu', now, current, copy(hoursFromReset(-6), []), reset);
		expect(rows.thisWeek).toMatchObject({ baselineScore: 0, baselineAt: reset });
		expect(rows.lastWeekEnd).toBeNull();
	});
});
