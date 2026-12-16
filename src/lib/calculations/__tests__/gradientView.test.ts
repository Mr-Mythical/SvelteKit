import { describe, expect, it } from 'vitest';
import { FULL_BAR_CHARACTERS, gradientBar, gradientScore, placeOf } from '../gradient';
import {
	axisMarks,
	gainPoints,
	gradientView,
	MAX_TYPED_SCORES,
	NEW_CHARACTER_SCORES,
	parseScores,
	points,
	scoresText,
	unlitParts
} from '../gradientView';
import { parseScoreTiers } from '../scoreColor';
import { KEYSTONE_ACHIEVEMENTS } from '../titleCutoff';
import { SCORE_TIER_PAIRS } from './fixtures/raiderioScoreTiers';

const tiers = parseScoreTiers(SCORE_TIER_PAIRS.map(([score, rgbHex]) => ({ score, rgbHex })))!;
const bar = gradientBar(tiers)!;

describe('parseScores', () => {
	it('reads scores however they are separated', () => {
		expect(parseScores('3250, 2900 2650;2400\n1900')).toEqual([3250, 2900, 2650, 2400, 1900]);
		expect(parseScores('3250,2900,2650')).toEqual([3250, 2900, 2650]);
		expect(parseScores('  3456.7 ')).toEqual([3456.7]);
	});

	it('reads a comma between one digit and three as a thousands separator', () => {
		expect(parseScores('3,250, 2,900')).toEqual([3250, 2900]);
		expect(parseScores('3,250,2,900')).toEqual([3250, 2900]);
		expect(parseScores('250,300')).toEqual([250, 300]);
		expect(parseScores('2900,265')).toEqual([2900, 265]);
		expect(parseScores('(3,250) x2,900')).toEqual([3250, 2900]);
		// Not after a decimal point: "3456.7,250" is two scores.
		expect(parseScores('3456.7,250')).toEqual([3456.7, 250]);
	});

	it('uses no lookbehind, which Safari before 16.4 cannot parse', () => {
		expect(parseScores.toString()).not.toContain('(?<');
	});

	it('leaves out what is not a score', () => {
		expect(parseScores('')).toEqual([]);
		expect(parseScores(null)).toEqual([]);
		expect(parseScores('abc, 0, -5, 123456')).toEqual([5]);
		expect(parseScores('<script>3000</script>')).toEqual([3000]);
	});

	it('stops after forty scores', () => {
		const many = Array.from({ length: 60 }, (_, i) => 1000 + i).join(',');
		expect(parseScores(many)).toHaveLength(MAX_TYPED_SCORES);
	});
});

describe('scoresText', () => {
	it('writes whole scores, leaving out characters without one', () => {
		expect(scoresText([3250.4, null, 2900.6, 0, undefined])).toBe('3250, 2901');
		expect(scoresText([3250, 2900], ',')).toBe('3250,2900');
		expect(parseScores(scoresText([4150, 3700, 3300]))).toEqual([4150, 3700, 3300]);
	});
});

describe('points', () => {
	it('writes shares as points out of a hundred', () => {
		expect(points(0.0664)).toBe('6.6');
		expect(points(1)).toBe('100.0');
		expect(points(0)).toBe('0.0');
		expect(gainPoints(0.0431)).toBe('+4.3');
		expect(gainPoints(0)).toBe('+0.0');
		expect(gainPoints(-1e-17)).toBe('+0.0');
	});
});

describe('gradientView', () => {
	const scores = [3700, null, 4150, 3300];
	const view = gradientView(bar, scores);

	it('adds up to the gradient score', () => {
		expect(view.score).toBeCloseTo(gradientScore(bar, scores), 12);
		expect(view.score).toBeCloseTo(0.31, 2);
		const worths = view.characters.reduce((sum, c) => sum + (c?.worth ?? 0), 0);
		expect(worths).toBeCloseTo(view.score, 12);
	});

	it('keeps the characters in the order given, with none for a missing score', () => {
		expect(view.characters.map((c) => c?.score ?? null)).toEqual([3700, null, 4150, 3300]);
		expect(view.characters[2]).toMatchObject({ index: 2, below: false });
		expect(view.lighting).toBe(3);
	});

	it('says which scores each character lights', () => {
		const top = view.characters[2]!;
		expect(top.lights!.to).toBeCloseTo(4150, 6);
		expect(placeOf(bar, top.lights!.to) - placeOf(bar, top.lights!.from)).toBeCloseTo(
			1 / FULL_BAR_CHARACTERS,
			9
		);
		expect(top.lights!.css).toMatch(/^linear-gradient\(90deg, #[0-9a-f]{6} 0%/);
	});

	it('marks a character that lights below its own colour', () => {
		const crowded = gradientView(bar, [3000, 2950]);
		expect(crowded.characters[0]!.below).toBe(false);
		expect(crowded.characters[1]!.below).toBe(true);
		expect(crowded.characters[1]!.lights!.to).toBeCloseTo(crowded.characters[0]!.lights!.from, 6);
		// The two stretches touch: one lit part with a seam between them.
		expect(crowded.parts).toHaveLength(1);
		expect(crowded.seams).toHaveLength(1);
		expect(crowded.seams[0]).toBeCloseTo(placeOf(bar, 3000) - 1 / FULL_BAR_CHARACTERS, 9);
	});

	it('has no seams between stretches that do not touch', () => {
		expect(view.parts).toHaveLength(3);
		expect(view.seams).toEqual([]);
	});

	it('leaves a character without colour when the bar under it is used up', () => {
		const stacked = gradientView(bar, [900, 900, 900]);
		expect(stacked.lighting).toBe(2);
		expect(stacked.characters[2]).toMatchObject({ lights: null, worth: 0, below: true });
	});

	it('says what 100 more score adds for each character', () => {
		const crowded = gradientView(bar, [3000, 2950]);
		expect(crowded.characters[0]!.next).toBeGreaterThan(0.004);
		// The alt passes the main at 3,000 and gains from there on.
		expect(crowded.characters[1]!.next).toBeGreaterThan(0);
		expect(gradientView(bar, [3000, 2850]).characters[1]!.next).toBe(0);
	});

	it('names the best push and what new characters add', () => {
		expect(view.push).not.toBeNull();
		expect(view.added.map((a) => a.score)).toEqual([2000, 2500, 3000]);
		expect(view.added[1].gain).toBeCloseTo(0.057, 3);
		expect(view.added[0].gain).toBeLessThan(view.added[1].gain);
	});

	it('marks where every character stands', () => {
		expect(view.marks.map((m) => m.index)).toEqual([2, 0, 3]);
		expect(view.marks[0].place).toBeCloseTo(placeOf(bar, 4150), 12);
	});

	it('is empty without scores', () => {
		const empty = gradientView(bar, []);
		expect(empty).toMatchObject({ score: 0, lighting: 0, parts: [], seams: [], push: null });
		expect(empty.added[1].gain).toBeGreaterThan(0.05);
	});
});

describe('unlitParts', () => {
	it('is what the lit parts leave', () => {
		expect(unlitParts([])).toEqual([[0, 1]]);
		expect(unlitParts([[0, 1]])).toEqual([]);
		expect(
			unlitParts([
				[0.2, 0.3],
				[0.6, 1]
			])
		).toEqual([
			[0, 0.2],
			[0.3, 0.6]
		]);
		expect(unlitParts([[0, 0.5]])).toEqual([[0.5, 1]]);
	});
});

describe('axisMarks', () => {
	const marks = axisMarks(bar);

	it('labels both ends of the scale and round scores between', () => {
		expect(marks[0]).toMatchObject({ score: 200, place: 0, narrow: true });
		expect(marks[marks.length - 1]).toMatchObject({ score: 4350, place: 1, narrow: true });
		expect(marks.map((m) => m.score)).toEqual([200, 1000, 2000, 2500, 3000, 3500, 4000, 4350]);
	});

	it('keeps labels apart, further apart on a narrow bar', () => {
		const gaps = (list: typeof marks) => list.slice(1).map((m, i) => m.place - list[i].place);
		expect(Math.min(...gaps(marks))).toBeGreaterThanOrEqual(0.07);
		const narrow = marks.filter((m) => m.narrow);
		expect(narrow.map((m) => m.score)).toEqual([200, 2500, 3000, 3500, 4350]);
		expect(Math.min(...gaps(narrow))).toBeGreaterThanOrEqual(0.16);
	});
});

describe('NEW_CHARACTER_SCORES', () => {
	it('takes Keystone Master, Hero and Legend from the achievement list', () => {
		const score = (name: string) => KEYSTONE_ACHIEVEMENTS.find((a) => a.name === name)!.score;
		expect(NEW_CHARACTER_SCORES).toEqual([
			{ label: 'Keystone Master', score: score('Keystone Master') },
			{ label: 'Keystone Hero', score: score('Keystone Hero') },
			{ label: 'Keystone Legend', score: score('Keystone Legend') }
		]);
	});
});
