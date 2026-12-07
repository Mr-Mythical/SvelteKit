import { describe, expect, it } from 'vitest';
import {
	cleanText,
	formatGoalDigest,
	formatGoalLine,
	formatPlanSteps,
	formatScoreBreakdown,
	type GoalLine
} from '../format';
import type { GoalPlan } from '$lib/calculations/goalPlan';

const plan: GoalPlan = {
	steps: [
		{ dungeon: 'Voidscar Arena', shortName: 'VA', fromLevel: 10, toLevel: 13, gain: 60 },
		{ dungeon: 'Murder Row', shortName: 'MR', fromLevel: 12, toLevel: 13, gain: 15 }
	],
	baseScore: 2800,
	projectedScore: 2875,
	reachable: true
};

const goal: GoalLine = {
	characterName: 'thrall',
	realm: 'tarren-mill',
	region: 'eu',
	score: 2812.4,
	targetScore: 3000,
	gain: 57.4,
	gainLabel: 'last week',
	plan
};

describe('cleanText', () => {
	it('strips mention and markdown characters', () => {
		expect(cleanText('@everyone **hi** `x`')).toBe('everyone hi x');
		expect(cleanText('<@123>')).toBe('123');
	});
});

describe('formatScoreBreakdown', () => {
	it('lists levels highest first with a calculator link', () => {
		const text = formatScoreBreakdown(3000, [
			{ level: 12, count: 3 },
			{ level: 13, count: 5 }
		]);
		expect(text).toContain('5 × **+13**, 3 × **+12**');
		expect(text).toContain('/rating-calculator?score=3000');
	});
});

describe('formatPlanSteps', () => {
	it('shows level, dungeon and gain per step', () => {
		expect(formatPlanSteps(plan)).toBe('**+13** VA (+60) · **+13** MR (+15)');
	});

	it('summarizes steps beyond the first five', () => {
		const many = { ...plan, steps: Array.from({ length: 7 }, () => plan.steps[0]) };
		expect(formatPlanSteps(many)).toContain('and 2 more');
	});
});

describe('formatGoalLine', () => {
	it('shows progress, gain and keys', () => {
		const text = formatGoalLine(goal);
		expect(text).toContain('**Thrall** · Tarren Mill EU: 2812 → 3000 (188 to go, +57 last week)');
		expect(text).toContain('Keys to time: **+13** VA (+60)');
	});

	it('reports a reached goal without a plan', () => {
		const text = formatGoalLine({ ...goal, score: 3005, plan: null, gain: null });
		expect(text).toContain('goal of 3000 reached');
		expect(text).not.toContain('Keys to time');
	});

	it('says so when runs are unavailable', () => {
		expect(formatGoalLine({ ...goal, plan: null })).toContain('Runs unavailable');
	});
});

describe('formatGoalDigest', () => {
	it('stays within the Discord message limit', () => {
		const long = { ...goal, characterName: 'x'.repeat(300) };
		const text = formatGoalDigest('Intro', Array(12).fill(long), 'Footer');
		expect(text.length).toBeLessThanOrEqual(2000);
		expect(text.endsWith('Footer')).toBe(true);
	});
});
