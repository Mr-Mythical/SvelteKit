import { describe, expect, it } from 'vitest';
import {
	cleanText,
	formatGoalDigest,
	formatGoalLine,
	formatGuildWeekly,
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

describe('formatGuildWeekly', () => {
	const week = {
		guildName: 'Pugs Anonymous',
		realmName: 'Tarren Mill',
		region: 'eu',
		weekOf: new Date('2026-12-02T04:00:00Z'),
		gainers: [
			{ displayName: 'Galdris', weekGain: 139.4, score: 2976.2 },
			{ displayName: 'Quiet', weekGain: null, score: 2000 }
		],
		top: [
			{ displayName: 'Zoltan', score: 3408 },
			{ displayName: 'Helka', score: 3339.4 }
		],
		url: 'https://mrmythical.com/guild/eu/tarren-mill/pugs-anonymous'
	};

	it("lists last week's gains and the top scores with a link", () => {
		const text = formatGuildWeekly(week);
		expect(text).toContain('**Pugs Anonymous** · Tarren Mill EU · Mythic+ week of 2 Dec');
		expect(text).toContain('1. Galdris **+139** (2,976)');
		expect(text).not.toContain('Quiet');
		expect(text).toContain('1. Zoltan 3,408\n2. Helka 3,339');
		expect(text.endsWith('<https://mrmythical.com/guild/eu/tarren-mill/pugs-anonymous>')).toBe(
			true
		);
	});

	it('says so when nobody gained, and strips markup from names', () => {
		const text = formatGuildWeekly({
			...week,
			guildName: '@everyone **Raid**',
			gainers: [],
			top: []
		});
		expect(text).toContain('No score gained that week.');
		expect(text).toContain('No member has a Mythic+ score yet.');
		expect(text).not.toContain('@');
	});
});
