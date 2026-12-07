import { describe, expect, it } from 'vitest';
import { planKeysForGoal, weekStartFor, type BestRun } from '../goalPlan';
import { scoreFormula } from '../keystoneCalculations';
import { dungeons } from '$lib/types/dungeons';

function timedRuns(levels: number[]): BestRun[] {
	return levels.map((level, i) => ({
		dungeon: dungeons[i].value,
		mythic_level: level,
		num_keystone_upgrades: 1,
		score: scoreFormula(level, 1)
	}));
}

describe('planKeysForGoal', () => {
	it('returns no steps when the runs already reach the target', () => {
		const runs = timedRuns([10, 10, 10, 10, 10, 10, 10, 10]);
		const plan = planKeysForGoal(runs, plan0(runs));
		expect(plan.steps).toEqual([]);
		expect(plan.reachable).toBe(true);
	});

	it('raises the lowest dungeons first and reaches the target', () => {
		const runs = timedRuns([12, 12, 12, 12, 12, 12, 8, 8]);
		const base = plan0(runs);
		const plan = planKeysForGoal(runs, base + 40);
		expect(plan.projectedScore).toBeGreaterThanOrEqual(base + 40);
		expect(plan.steps.map((s) => s.dungeon).sort()).toEqual(
			[dungeons[6].value, dungeons[7].value].sort()
		);
		for (const step of plan.steps) expect(step.toLevel).toBeLessThan(12);
	});

	it('plans a first run for dungeons with no run', () => {
		const plan = planKeysForGoal([], 155);
		expect(plan.steps).toHaveLength(1);
		expect(plan.steps[0]).toMatchObject({ fromLevel: 0, toLevel: 2, gain: 155 });
	});

	it('asks to time the same level when the best run was over time', () => {
		const runs = timedRuns([10, 10, 10, 10, 10, 10, 10, 10]);
		runs[0] = { ...runs[0], num_keystone_upgrades: 0, score: scoreFormula(10, 1) - 15 };
		const plan = planKeysForGoal(runs, plan0(runs) + 10);
		expect(plan.steps).toHaveLength(1);
		expect(plan.steps[0]).toMatchObject({ dungeon: dungeons[0].value, toLevel: 10, gain: 15 });
	});

	it('never suggests a key that would not raise the score', () => {
		const runs = timedRuns([10, 10, 10, 10, 10, 10, 10, 10]);
		// A +2-chest +10 already scores as much as a just-timed +11.
		runs[0] = { ...runs[0], num_keystone_upgrades: 3, score: scoreFormula(10, 3) };
		const plan = planKeysForGoal(runs, plan0(runs) + 200);
		for (const step of plan.steps) expect(step.gain).toBeGreaterThan(0);
	});

	it('flags targets beyond the search cap as unreachable', () => {
		const plan = planKeysForGoal([], 100000);
		expect(plan.reachable).toBe(false);
	});
});

function plan0(runs: BestRun[]): number {
	return runs.reduce((sum, r) => sum + r.score, 0);
}

describe('weekStartFor', () => {
	it('uses Tuesday 15:00 UTC for US', () => {
		// Wednesday 2 Dec 2026
		expect(weekStartFor('us', new Date('2026-12-02T10:00:00Z')).toISOString()).toBe(
			'2026-12-01T15:00:00.000Z'
		);
		// Tuesday before the reset hour still belongs to the previous week.
		expect(weekStartFor('us', new Date('2026-12-01T14:59:00Z')).toISOString()).toBe(
			'2026-11-24T15:00:00.000Z'
		);
	});

	it('uses Wednesday 04:00 UTC for EU', () => {
		expect(weekStartFor('eu', new Date('2026-12-02T04:00:00Z')).toISOString()).toBe(
			'2026-12-02T04:00:00.000Z'
		);
		expect(weekStartFor('eu', new Date('2026-12-02T03:00:00Z')).toISOString()).toBe(
			'2026-11-25T04:00:00.000Z'
		);
	});
});
