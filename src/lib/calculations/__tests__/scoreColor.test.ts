import { describe, expect, it } from 'vitest';
import {
	contrastOnLightCard,
	isScoreTiers,
	parseScoreTiers,
	scoreColor,
	scoreColorStyle,
	scoreTier,
	shadeOnLight
} from '../scoreColor';
import { SCORE_TIER_PAIRS } from './fixtures/raiderioScoreTiers';

// Raider.IO's answer has more keys than the two the site reads.
const answer = SCORE_TIER_PAIRS.map(([score, rgbHex]) => ({
	score,
	rgbHex,
	rgbDecimal: parseInt(rgbHex.slice(1), 16),
	rgbInteger: [1, 3, 5].map((i) => parseInt(rgbHex.slice(i, i + 2), 16))
}));
const tiers = parseScoreTiers(answer)!;

describe('parseScoreTiers', () => {
	it('reads every tier of a real answer, highest first', () => {
		expect(tiers).toHaveLength(167);
		expect(tiers[0]).toEqual([4350, 'ff8000']);
		expect(tiers[tiers.length - 1]).toEqual([200, 'ffffff']);
		expect(tiers.every((tier, i) => i === 0 || tiers[i - 1][0] > tier[0])).toBe(true);
	});

	it('sorts, lowercases and skips entries it cannot use', () => {
		expect(
			parseScoreTiers([
				{ score: 500, rgbHex: '#AABBCC' },
				null,
				{ score: 'high', rgbHex: '#ffffff' },
				{ score: 900, rgbHex: 'not a colour' },
				{ score: 2000, rgbHex: '0070dd' },
				{ score: 500, rgbHex: '#000000' }
			])
		).toEqual([
			[2000, '0070dd'],
			[500, 'aabbcc']
		]);
	});

	it('is null without a usable tier', () => {
		expect(parseScoreTiers(null)).toBeNull();
		expect(parseScoreTiers({ error: 'Bad Request' })).toBeNull();
		expect(parseScoreTiers([])).toBeNull();
		expect(parseScoreTiers([{ score: 1 }])).toBeNull();
	});
});

describe('isScoreTiers', () => {
	it('accepts a parsed scale and nothing else', () => {
		expect(isScoreTiers(tiers)).toBe(true);
		expect(isScoreTiers(JSON.parse(JSON.stringify(tiers)))).toBe(true);
		expect(isScoreTiers([])).toBe(false);
		expect(isScoreTiers(null)).toBe(false);
		expect(isScoreTiers({ not: 'tiers' })).toBe(false);
		expect(isScoreTiers([[3000, 'red']])).toBe(false);
		expect(isScoreTiers([['3000', '256ede']])).toBe(false);
	});

	it('refuses what parseScoreTiers never returns', () => {
		// A '#' would make scoreColor write '##0070dd'.
		expect(isScoreTiers([[3000, '#0070dd']])).toBe(false);
		expect(isScoreTiers([[3000, '0070DD']])).toBe(false);
		expect(isScoreTiers([[Infinity, '0070dd']])).toBe(false);
		expect(isScoreTiers([[NaN, '0070dd']])).toBe(false);
		// Lowest first would give every score the lowest tier.
		expect(
			isScoreTiers([
				[1000, 'ffffff'],
				[3000, '0070dd']
			])
		).toBe(false);
		expect(
			isScoreTiers([
				[3000, '0070dd'],
				[3000, 'ffffff']
			])
		).toBe(false);
		expect(
			isScoreTiers([
				[3000, '0070dd'],
				[1000, 'ffffff']
			])
		).toBe(true);
	});
});

describe('scoreColor', () => {
	it('is the colour of the highest tier the score has reached', () => {
		expect(scoreColor(tiers, 4350)).toBe('#ff8000');
		expect(scoreColor(tiers, 4349.9)).toBe('#fe7e16');
		expect(scoreColor(tiers, 4290)).toBe('#fe7e16');
		expect(scoreColor(tiers, 3034.5)).toBe(`#${tiers.find((tier) => tier[0] <= 3034.5)![1]}`);
	});

	it('keeps the top colour above the scale and the bottom colour under it', () => {
		expect(scoreColor(tiers, 5200)).toBe('#ff8000');
		expect(scoreColor(tiers, 170)).toBe('#ffffff');
	});

	it('has no colour without a score or without the scale', () => {
		expect(scoreColor(tiers, 0)).toBeNull();
		expect(scoreColor(tiers, null)).toBeNull();
		expect(scoreColor(tiers, undefined)).toBeNull();
		expect(scoreColor(tiers, Number.NaN)).toBeNull();
		expect(scoreColor(null, 3000)).toBeNull();
		expect(scoreColor([], 3000)).toBeNull();
		expect(scoreTier(undefined, 3000)).toBeNull();
	});
});

describe('scoreColorStyle', () => {
	it('carries the colour and its shade for light backgrounds', () => {
		expect(scoreColorStyle(tiers, 4400)).toBe(
			`--score:#ff8000;--score-light:#${shadeOnLight('ff8000')}`
		);
		expect(scoreColorStyle(tiers, 0)).toBeUndefined();
		expect(scoreColorStyle(null, 4400)).toBeUndefined();
	});
});

describe('shades for light backgrounds', () => {
	it('reads at 4.5:1 or better on the light card for every tier', () => {
		for (const [score, color] of tiers) {
			expect(
				contrastOnLightCard(shadeOnLight(color)),
				`tier ${score} (#${color})`
			).toBeGreaterThanOrEqual(4.5);
		}
	});

	it('is no darker than needed', () => {
		// 8-bit rounding leaves a little room above the 4.6 the search aims for.
		for (const [, color] of tiers) {
			const shade = shadeOnLight(color);
			if (shade !== color) expect(contrastOnLightCard(shade)).toBeLessThan(4.75);
		}
	});

	it('keeps the hue: white turns grey, green stays green, orange stays orange', () => {
		const channels = (hex: string) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
		const [r, g, b] = channels(shadeOnLight('ffffff'));
		expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(1);
		const green = channels(shadeOnLight('40ff27'));
		expect(green[1]).toBeGreaterThan(green[0] + 60);
		expect(green[1]).toBeGreaterThan(green[2] + 60);
		const orange = channels(shadeOnLight('ff8000'));
		expect(orange[0]).toBeGreaterThan(orange[1]);
		expect(orange[1]).toBeGreaterThan(orange[2]);
	});

	it('leaves a colour that already reads alone', () => {
		expect(shadeOnLight('5a2d0c')).toBe('5a2d0c');
	});

	it('keeps neighbouring tiers apart', () => {
		expect(new Set(tiers.map((tier) => shadeOnLight(tier[1]))).size).toBeGreaterThan(150);
	});

	it('gives the same shade every time', () => {
		expect(shadeOnLight('40ff27')).toBe(shadeOnLight('40ff27'));
		expect(shadeOnLight('40ff27')).toMatch(/^[0-9a-f]{6}$/);
	});
});
