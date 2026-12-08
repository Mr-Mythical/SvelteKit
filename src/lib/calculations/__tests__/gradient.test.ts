import { describe, expect, it } from 'vitest';
import {
	FULL_BAR_CHARACTERS,
	barGradient,
	bestPush,
	colorAtPlace,
	gainAt,
	gainFromNew,
	gradientBar,
	gradientScore,
	ladder,
	litParts,
	placeOf,
	scoreAtPlace,
	stretches,
	worthBetween
} from '../gradient';
import { parseScoreTiers } from '../scoreColor';
import { SCORE_TIER_PAIRS } from './fixtures/raiderioScoreTiers';

const tiers = parseScoreTiers(SCORE_TIER_PAIRS.map(([score, rgbHex]) => ({ score, rgbHex })))!;
const bar = gradientBar(tiers)!;
const spread = (low: number, high: number, count: number) =>
	Array.from({ length: count }, (_, i) => Math.round(low + ((high - low) * i) / (count - 1)));
const heroAlts = spread(2500, 2700, 12);

describe('gradientBar', () => {
	it('lays the scale out by colour, lowest tier first', () => {
		expect(bar.scores[0]).toBe(200);
		expect(bar.scores[bar.scores.length - 1]).toBe(4350);
		expect(bar.places[0]).toBe(0);
		expect(bar.places[bar.places.length - 1]).toBe(1);
		expect(bar.places.every((place, i) => i === 0 || place >= bar.places[i - 1])).toBe(true);
	});

	it('gives the pale white-to-green half of the scores about a fifth of the bar', () => {
		expect(placeOf(bar, 2200)).toBeCloseTo(0.22, 2);
		expect(placeOf(bar, 3075)).toBeCloseTo(0.58, 2);
		expect(placeOf(bar, 3475)).toBeCloseTo(0.72, 2);
	});

	it('needs a scale of two colours or more', () => {
		expect(gradientBar(null)).toBeNull();
		expect(gradientBar([])).toBeNull();
		expect(gradientBar([[3000, '0070dd']])).toBeNull();
		expect(
			gradientBar([
				[3000, '0070dd'],
				[2000, '0070dd']
			])
		).toBeNull();
	});

	it('works the bar out once for a scale', () => {
		expect(gradientBar(tiers)).toBe(bar);
	});
});

describe('places and scores', () => {
	it('keeps scores under and above the scale at its ends', () => {
		expect(placeOf(bar, 150)).toBe(0);
		expect(placeOf(bar, 200)).toBe(0);
		expect(placeOf(bar, 4350)).toBe(1);
		expect(placeOf(bar, 5000)).toBe(1);
		expect(placeOf(bar, Number.NaN)).toBe(0);
	});

	it('moves a little with every point of score', () => {
		expect(placeOf(bar, 3010)).toBeGreaterThan(placeOf(bar, 3000));
	});

	it('goes from a score to its place and back', () => {
		for (const score of [200, 640, 1999, 2200, 2987.5, 3075, 3476, 4100, 4350]) {
			expect(scoreAtPlace(bar, placeOf(bar, score))).toBeCloseTo(score, 6);
		}
		expect(scoreAtPlace(bar, -1)).toBe(200);
		expect(scoreAtPlace(bar, 2)).toBe(4350);
	});

	it('names the colour at a place', () => {
		expect(colorAtPlace(bar, 0)).toBe('ffffff');
		expect(colorAtPlace(bar, 1)).toBe('ff8000');
		expect(colorAtPlace(bar, placeOf(bar, 2200))).toBe('1eff00');
		expect(colorAtPlace(bar, 7)).toBe('ff8000');
	});
});

describe('barGradient', () => {
	it('draws the whole bar from white to orange', () => {
		const css = barGradient(bar);
		expect(css.startsWith('linear-gradient(90deg, #ffffff 0%, ')).toBe(true);
		expect(css.endsWith(', #ff8000 100%)')).toBe(true);
		expect(css.split('#').length - 1).toBe(tiers.length);
	});

	it('draws a part of the bar from end to end', () => {
		const css = barGradient(bar, placeOf(bar, 3075), placeOf(bar, 3475));
		expect(css.startsWith('linear-gradient(90deg, #0070dd 0%, ')).toBe(true);
		expect(css.endsWith(', #a335ee 100%)')).toBe(true);
		expect(barGradient(bar, 0.5, 0.5)).toMatch(
			/^linear-gradient\(90deg, #\w{6} 0%, #\w{6} 100%\)$/
		);
	});
});

describe('worthBetween', () => {
	it('counts the top of the bar five times the bottom', () => {
		expect(worthBetween(0, 1)).toBeCloseTo(1, 12);
		const size = 1 / FULL_BAR_CHARACTERS;
		expect(worthBetween(0, size)).toBeCloseTo(0.0296, 4);
		expect(worthBetween(1 - size, 1)).toBeCloseTo(0.1243, 4);
		expect(worthBetween(0.999, 1) / worthBetween(0, 0.001)).toBeCloseTo(5, 1);
	});
});

describe('stretches', () => {
	it('lights a thirteenth of the bar, ending at the character', () => {
		const [stretch] = stretches(bar, [3000]);
		expect(stretch).toMatchObject({ index: 0, score: 3000 });
		expect(stretch.to).toBe(placeOf(bar, 3000));
		expect(stretch.to - stretch.from).toBeCloseTo(1 / FULL_BAR_CHARACTERS, 12);
		expect(stretch.worth).toBeCloseTo(worthBetween(stretch.from, stretch.to), 12);
	});

	it('gives the second of two characters on one colour the stretch below', () => {
		const [first, second] = stretches(bar, [3000, 3000]);
		expect(first.index).toBe(0);
		expect(second.index).toBe(1);
		expect(second.to).toBeCloseTo(first.from, 12);
		expect(second.own).toBe(first.own);
	});

	it('leaves a character its own stretch when the one above does not reach it', () => {
		const [high, low] = stretches(bar, [2000, 4000]);
		expect(high.index).toBe(1);
		expect(low.to).toBe(placeOf(bar, 2000));
	});

	it('leaves out characters without a score', () => {
		expect(stretches(bar, [null, 0, undefined, Number.NaN, -5, 2600]).map((s) => s.index)).toEqual([
			5
		]);
	});

	it('lights nothing for a character under the scale or when the bar is used up', () => {
		expect(stretches(bar, [150])[0]).toMatchObject({ from: 0, to: 0, worth: 0 });
		const lit = stretches(bar, Array(15).fill(4350));
		expect(lit.filter((s) => s.to > s.from)).toHaveLength(FULL_BAR_CHARACTERS);
		expect(lit[14].worth).toBe(0);
	});
});

describe('gradientScore', () => {
	const cases: [string, number[], number][] = [
		['one title-level main', [4200], 0.12],
		['one main at 2,600', [2600], 0.06],
		['three barely played alts', [400, 1200, 2000], 0.08],
		['a title pusher with two strong alts', [4150, 3700, 3300], 0.31],
		['a top 1% player with four characters', [3900, 3650, 3400, 3150], 0.39],
		['twelve alts at Keystone Hero', heroAlts, 0.27],
		['twelve alts spread from 600 to 2,800', spread(600, 2800, 12), 0.29],
		[
			'eight characters from 1,500 to 3,900',
			[3900, 3600, 3350, 3100, 2900, 2700, 2400, 1500],
			0.62
		],
		['thirteen characters at 4,200', Array(13).fill(4200), 0.95]
	];
	it.each(cases)('scores %s', (_name, scores, expected) => {
		expect(gradientScore(bar, scores)).toBeCloseTo(expected, 2);
	});

	it('is 0 with nothing lit and 1 for a full bar', () => {
		expect(gradientScore(bar, [])).toBe(0);
		expect(gradientScore(bar, [null, 0])).toBe(0);
		expect(gradientScore(bar, Array(13).fill(4350))).toBeCloseTo(1, 9);
		expect(gradientScore(bar, Array(20).fill(5000))).toBeCloseTo(1, 9);
		expect(
			gradientScore(
				bar,
				ladder(bar).map((step) => step.toScore)
			)
		).toBeCloseTo(1, 6);
	});

	it('never drops when a character gains score', () => {
		// A fixed list of pseudo-random accounts and pushes.
		let seed = 7;
		const random = () => {
			seed = (seed * 1103515245 + 12345) % 2147483648;
			return seed / 2147483648;
		};
		for (let round = 0; round < 300; round++) {
			const scores = Array.from({ length: 1 + Math.floor(random() * 16) }, () =>
				Math.round(100 + random() * 4400)
			);
			const index = Math.floor(random() * scores.length);
			const gain = gainAt(bar, scores, index, scores[index] + Math.round(random() * 600));
			expect(gain, `${scores.join(',')} pushing #${index}`).toBeGreaterThanOrEqual(-1e-12);
		}
	});
});

describe('litParts', () => {
	it('joins stretches that touch and keeps gaps', () => {
		const parts = litParts(stretches(bar, [3000, 3000, 1000]));
		expect(parts).toHaveLength(2);
		expect(parts[1][1]).toBe(placeOf(bar, 3000));
		expect(parts[1][1] - parts[1][0]).toBeCloseTo(2 / FULL_BAR_CHARACTERS, 12);
		expect(parts[0][1]).toBe(placeOf(bar, 1000));
		expect(parts[0][1] - parts[0][0]).toBeCloseTo(1 / FULL_BAR_CHARACTERS, 12);
		expect(litParts(stretches(bar, [150]))).toEqual([]);
		// A character near the bottom lights what there is under it.
		expect(litParts(stretches(bar, [400]))).toEqual([[0, placeOf(bar, 400)]]);
	});
});

describe('ladder', () => {
	it('is thirteen stretches from the top of the scale to its bottom', () => {
		const steps = ladder(bar);
		expect(steps).toHaveLength(FULL_BAR_CHARACTERS);
		expect(steps[0].toScore).toBe(4350);
		expect(steps[steps.length - 1].fromScore).toBe(200);
		expect(steps.reduce((sum, step) => sum + step.worth, 0)).toBeCloseTo(1, 9);
		expect(steps.every((step, i) => i === 0 || step.toScore < steps[i - 1].toScore)).toBe(true);
		expect(Math.round(steps[0].fromScore)).toBe(4032);
		expect(Math.round(steps[steps.length - 1].toScore)).toBe(863);
	});
});

describe('gains', () => {
	it('adds most when an alt climbs out of a crowd', () => {
		const pushed = [...heroAlts];
		pushed[0] = 3000;
		expect(gradientScore(bar, pushed) - gradientScore(bar, heroAlts)).toBeCloseTo(0.08, 2);
		expect(gainAt(bar, heroAlts, 0, 3000)).toBeCloseTo(0.08, 2);
	});

	it('adds little when a lone character climbs', () => {
		expect(gainAt(bar, [3900, 3700, 3300], 0, 4150)).toBeCloseTo(0.0086, 3);
	});

	it('counts a new character by the stretch it lights', () => {
		expect(gainFromNew(bar, [4150, 3700, 3300], 2500)).toBeCloseTo(0.057, 3);
		expect(gainFromNew(bar, [4150, 3700, 3300], 1000)).toBeCloseTo(0.031, 3);
		expect(gainFromNew(bar, Array(13).fill(4350), 4350)).toBe(0);
	});
});

describe('bestPush', () => {
	it('sends the top of a crowd up until the alt under it has its own colour', () => {
		// Twelve alts share six stretches' worth of bar; the top one frees room for the rest.
		const push = bestPush(bar, heroAlts)!;
		expect(push.index).toBe(heroAlts.indexOf(2700));
		expect(push.from).toBe(2700);
		expect(push.to).toBeGreaterThanOrEqual(2840);
		expect(push.to).toBeLessThanOrEqual(2880);
		expect(push.gain).toBeGreaterThan(0.06);
		expect(push.gain).toBeCloseTo(gainAt(bar, heroAlts, push.index, push.to), 12);
	});

	it('stops a character where it would run into the next one', () => {
		// The 2,900 character lights down to about 2,720; under that the 2,650 one climbs freely.
		const scores = [3250, 2900, 2650];
		const push = bestPush(bar, scores)!;
		const blocked = scoreAtPlace(bar, stretches(bar, scores)[1].from);
		expect(push.index).toBe(2);
		expect(push.to).toBeGreaterThanOrEqual(Math.floor(blocked / 20) * 20);
		expect(push.to).toBeLessThanOrEqual(Math.ceil(blocked / 20) * 20);
		expect(push.gain).toBeGreaterThan(0);
	});

	it('prefers the character whose points pay most', () => {
		// The 2,650 alt is under the 2,700 one and follows it up; the 1,000 alt is alone on pale colours.
		const scores = [1000, 2700, 2650];
		const push = bestPush(bar, scores)!;
		expect(push.index).toBe(1);
		// It pays double until the alt under it has its own colour, a stretch above 2,650.
		const free = scoreAtPlace(bar, placeOf(bar, 2650) + 1 / FULL_BAR_CHARACTERS);
		expect(Math.abs(push.to - free)).toBeLessThanOrEqual(20);
	});

	it('pushes the higher of two characters that stand together', () => {
		// The alt gains nothing until it has passed the main.
		expect(gainAt(bar, [3000, 2950], 1, 3000)).toBe(0);
		expect(bestPush(bar, [3000, 2950])!.index).toBe(0);
	});

	it('goes as far as it looks when every point pays the same', () => {
		const push = bestPush(bar, [2600])!;
		expect(push.to).toBe(3000);
		expect(push.gain).toBeCloseTo(gainAt(bar, [2600], 0, 3000), 12);
	});

	it('takes scores with decimals', () => {
		const push = bestPush(bar, [2699.6, 2650.2, 1000.4])!;
		expect(push.index).toBe(0);
		expect(push.from).toBe(2699.6);
		expect(push.to % 20).toBe(0);
	});

	it('has nothing to say without a character below the top', () => {
		expect(bestPush(bar, [])).toBeNull();
		expect(bestPush(bar, [null, 0])).toBeNull();
		expect(bestPush(bar, [4350])).toBeNull();
	});

	it('stops at the top of the scale', () => {
		const push = bestPush(bar, [4300])!;
		expect(push.to).toBe(4350);
	});
});
