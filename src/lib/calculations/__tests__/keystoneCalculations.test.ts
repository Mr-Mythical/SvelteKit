import { describe, expect, it } from 'vitest';
import {
	KEYSTONE_SCORING,
	calculateKeystoneBreakdown,
	computeRunLevelsForScore,
	scoreFormula
} from '../keystoneCalculations';

const total = (levels: number[]) => levels.reduce((sum, level) => sum + scoreFormula(level, 1), 0);

describe('scoreFormula', () => {
	it('gives nothing below a +2', () => {
		expect(scoreFormula(0)).toBe(0);
		expect(scoreFormula(1)).toBe(0);
	});

	it('adds 15 a level and 15 more at each affix level', () => {
		expect(scoreFormula(2)).toBe(155);
		expect(scoreFormula(3)).toBe(170);
		expect(scoreFormula(4)).toBe(185);
		// +5, +7, +10 and +12 each add an affix bonus.
		expect(scoreFormula(5)).toBe(215);
		expect(scoreFormula(7)).toBe(260);
		expect(scoreFormula(10)).toBe(320);
		expect(scoreFormula(12)).toBe(365);
		expect(scoreFormula(29)).toBe(620);
		expect(scoreFormula(30)).toBe(635);
	});

	it('adds the time bonus for 2 and 3 stars and none otherwise', () => {
		expect(scoreFormula(10, 1)).toBe(320);
		expect(scoreFormula(10, 2)).toBe(327.5);
		expect(scoreFormula(10, 3)).toBe(335);
		expect(scoreFormula(10, 0)).toBe(320);
		expect(scoreFormula(10, 4)).toBe(320);
	});
});

describe('computeRunLevelsForScore', () => {
	it('plans nothing for no target', () => {
		expect(computeRunLevelsForScore(0)).toEqual([]);
		expect(computeRunLevelsForScore(-5)).toEqual([]);
	});

	it('lays out +2 keys until a low target is met', () => {
		expect(computeRunLevelsForScore(400)).toEqual([2, 2, 2, 0, 0, 0, 0, 0]);
		expect(total(computeRunLevelsForScore(400))).toBeGreaterThanOrEqual(400);
	});

	it('puts every dungeon at one level when the target is exactly that level', () => {
		expect(computeRunLevelsForScore(8 * scoreFormula(12))).toEqual(Array(8).fill(12));
	});

	it('mixes two neighbouring levels and reaches the target', () => {
		for (const target of [1240, 2000, 2500, 3000, 3333, 4000, 4960]) {
			const levels = computeRunLevelsForScore(target);
			expect(levels).toHaveLength(8);
			expect(total(levels), String(target)).toBeGreaterThanOrEqual(target);
			expect(Math.max(...levels) - Math.min(...levels)).toBeLessThanOrEqual(1);
		}
	});

	it('plans targets above 8 x +29 with +30 keys instead of returning nothing', () => {
		for (const target of [4961, 5000, 5080]) {
			const levels = computeRunLevelsForScore(target);
			expect(levels).toHaveLength(8);
			expect(total(levels), String(target)).toBeGreaterThanOrEqual(target);
		}
		expect(computeRunLevelsForScore(5080)).toEqual(Array(8).fill(30));
	});

	it('plans every dungeon at the highest level searched when the target is out of reach', () => {
		expect(computeRunLevelsForScore(9000)).toEqual(
			Array(8).fill(KEYSTONE_SCORING.MAX_LEVEL_SEARCH)
		);
	});
});

describe('calculateKeystoneBreakdown', () => {
	it('counts keys by level, lowest level first, and leaves out unused dungeons', () => {
		expect(calculateKeystoneBreakdown(400)).toEqual([{ level: 2, count: 3 }]);
		expect(calculateKeystoneBreakdown(5000)).toEqual([
			{ level: 29, count: 5 },
			{ level: 30, count: 3 }
		]);
	});

	it('is never empty for a positive target', () => {
		expect(calculateKeystoneBreakdown(4961).length).toBeGreaterThan(0);
	});
});
