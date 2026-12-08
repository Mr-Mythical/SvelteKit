import { describe, expect, it } from 'vitest';
import { decodePng } from './decodePng';
import { gradientCardFacts, gradientCardKey, renderGradientCard } from '../og/gradientCard';
import { gradientBar, rgbAtPlace, type GradientBar } from '$lib/calculations/gradient';
import type { ScoreTiers } from '$lib/calculations/scoreColor';

const TIERS: ScoreTiers = [
	[3500, 'ff8000'],
	[3000, 'a335ee'],
	[2500, '0070dd'],
	[1500, '1eff00'],
	[200, 'ffffff']
];
const bar = gradientBar(TIERS) as GradientBar;

const scores = [3250.4, 2900, 2100];
const CHARACTER = { eyebrow: 'EU · Tarren Mill', name: 'Thrall', classColor: '#0070dd' };
const factsFor = (list: readonly number[], colours: GradientBar = bar) =>
	gradientCardFacts(CHARACTER, list, colours);

const BG = [0x11, 0x0a, 0x0b];
const FG = [0xff, 0xfa, 0xf5];
const BAR = { left: 72, width: 1056, top: 432, height: 88 };

describe('gradientCardFacts', () => {
	it('says how many characters there are and between which scores', () => {
		const facts = factsFor(scores, bar)!;
		expect(facts.meta).toBe('3 characters · Mythic+ scores from 2,100 to 3,250');
		expect(facts.score).toMatch(/^\d+\.\d$/);
		expect(Number(facts.score)).toBeGreaterThan(0);
		// One mark for each character.
		expect(facts.shape.marks).toHaveLength(3);
		expect(facts.shape.parts.length).toBeGreaterThan(0);
	});

	it('has words for one character and for characters on the same score', () => {
		expect(factsFor([3421], bar)!.meta).toBe('One character · Mythic+ score 3,421');
		expect(factsFor([2500, 2500], bar)!.meta).toBe('2 characters · Mythic+ score 2,500 each');
	});

	it('reads scores as whole numbers and leaves out what is no score', () => {
		const facts = factsFor([3250.4, 0, -20, Number.NaN], bar)!;
		expect(facts.meta).toBe('One character · Mythic+ score 3,250');
		expect(facts.shape.marks).toHaveLength(1);
	});

	it('has nothing without a score', () => {
		expect(factsFor([], bar)).toBeNull();
		expect(factsFor([0, -1], bar)).toBeNull();
	});

	it('says the same whatever order the scores come in', () => {
		const one = factsFor([2100, 3250, 2900], bar)!;
		const other = factsFor(scores, bar)!;
		expect(one.meta).toBe(other.meta);
		expect(one.score).toBe(other.score);
		expect(one.shape.parts).toEqual(other.shape.parts);
		expect(one.shape.seams).toEqual(other.shape.seams);
		expect(one.shape.marks.map((mark) => mark.place)).toEqual(
			other.shape.marks.map((mark) => mark.place)
		);
	});
});

describe('gradientCardKey', () => {
	const key = (list: number[] = scores, colours: GradientBar = bar) =>
		gradientCardKey(factsFor(list, colours)!);

	it('stays the same for the same picture', () => {
		expect(key()).toBe(key());
		expect(key()).toMatch(/^[0-9a-z]+$/);
		// The same scores in another order, or written with decimals.
		expect(key([2100, 2900, 3250])).toBe(key());
		expect(key([3250, 2900.2, 2100])).toBe(key());
	});

	it('changes with anything the picture shows', () => {
		const known = key();
		// One character fewer, one more, and a score that moved.
		expect(key(scores.slice(0, 2))).not.toBe(known);
		expect(key([...scores, 900])).not.toBe(known);
		expect(key([3300, 2900, 2100])).not.toBe(known);
		const moved = gradientBar([[3600, 'ff8000'], ...TIERS.slice(1)]) as GradientBar;
		const recoloured = gradientBar([[3500, 'ff8001'], ...TIERS.slice(1)]) as GradientBar;
		expect(key(scores, moved)).not.toBe(known);
		expect(key(scores, recoloured)).not.toBe(known);
	});

	it('changes with the character', () => {
		const known = key();
		for (const change of [
			{ name: 'Jaina' },
			{ eyebrow: 'US · Area 52' },
			{ classColor: '#ff7c0a' }
		]) {
			expect(
				gradientCardKey(gradientCardFacts({ ...CHARACTER, ...change }, scores, bar)!)
			).not.toBe(known);
		}
	});
});

describe('renderGradientCard', () => {
	const xAt = (place: number) => BAR.left + Math.floor(place * BAR.width);

	it('draws a valid 1200×630 palette PNG', async () => {
		const png = await renderGradientCard(factsFor(scores, bar)!);
		expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
		const image = decodePng(png);
		expect(image).toMatchObject({ width: 1200, height: 630, colourType: 3 });
		expect(image.palette.length % 3).toBe(0);
		expect(image.palette.length).toBeLessThanOrEqual(256 * 3);
		expect(image.rows.length).toBe((1200 + 1) * 630);
		expect(image.colourAt(1150, 300)).toEqual(BG);

		// The gradient score is the headline, in the text colour.
		let scorePixels = 0;
		for (let y = 270; y < 355; y++) {
			for (let x = 72; x < 440; x++) {
				const [r, g, b] = image.colourAt(x, y);
				if (r === FG[0] && g === FG[1] && b === FG[2]) scorePixels++;
			}
		}
		expect(scorePixels).toBeGreaterThan(3000);

		// The class colour: the band across the top, and the name.
		expect(image.colourAt(600, 4)).toEqual([0x00, 0x70, 0xdd]);
		let namePixels = 0;
		for (let y = 110; y < 200; y++) {
			for (let x = 72; x < 500; x++) {
				const [r, g, b] = image.colourAt(x, y);
				if (r === 0x00 && g === 0x70 && b === 0xdd) namePixels++;
			}
		}
		expect(namePixels).toBeGreaterThan(1000);
	});

	it('lights the parts the characters light and dims the rest', async () => {
		const facts = factsFor(scores, bar)!;
		const image = decodePng(await renderGradientCard(facts));
		const middle = BAR.top + BAR.height / 2;
		const distance = (a: number[], b: number[]) =>
			Math.max(...a.map((value, i) => Math.abs(value - b[i])));

		// Lit: the bar's own colour there, to within one step of the drawing.
		const [from, to] = facts.shape.parts[facts.shape.parts.length - 1];
		const lit = (from + to) / 2;
		expect(distance(image.colourAt(xAt(lit), middle), rgbAtPlace(bar, lit))).toBeLessThan(24);

		// Unlit: above the highest character nothing is lit; the colour is close to the background.
		expect(to).toBeLessThan(0.99);
		const dark = image.colourAt(xAt((to + 1) / 2), middle);
		expect(dark).not.toEqual(BG);
		expect(distance(dark, BG)).toBeLessThan(48);

		// The whole height of the bar is the same, and nothing is drawn beside it.
		expect(image.colourAt(xAt(lit), BAR.top)).toEqual(image.colourAt(xAt(lit), middle));
		expect(image.colourAt(xAt(lit), BAR.top + BAR.height - 1)).toEqual(
			image.colourAt(xAt(lit), middle)
		);
		expect(image.colourAt(xAt(lit), BAR.top + BAR.height)).toEqual(BG);
		expect(image.colourAt(BAR.left - 1, middle)).toEqual(BG);
		expect(image.colourAt(BAR.left + BAR.width, middle)).toEqual(BG);
	});

	it('breaks the bar between two characters and marks each character', async () => {
		// Three characters that stand together light three stretches in a row.
		const facts = factsFor([3400, 3390, 3380], bar)!;
		expect(facts.shape.seams).toHaveLength(2);
		const image = decodePng(await renderGradientCard(facts));
		const middle = BAR.top + BAR.height / 2;
		for (const seam of facts.shape.seams) {
			expect(image.colourAt(BAR.left + Math.round(seam * BAR.width), middle)).toEqual(BG);
		}
		for (const mark of facts.shape.marks) {
			const x = BAR.left + Math.min(BAR.width - 2, Math.round(mark.place * BAR.width));
			expect(image.colourAt(x, BAR.top - 10)).toEqual(FG);
		}
	});

	it('keeps to 256 colours however the bar is lit', async () => {
		const full = Array.from({ length: 40 }, (_, i) => 3600 - i * 80);
		const scattered = [3500, 2600, 1700, 800, 300];
		for (const list of [full, scattered, [150]]) {
			const image = decodePng(await renderGradientCard(factsFor(list, bar)!));
			expect(image.palette.length).toBeLessThanOrEqual(256 * 3);
			expect(image.rows.length).toBe((1200 + 1) * 630);
		}
	});

	it('draws the same image for the same facts', async () => {
		const facts = factsFor(scores, bar)!;
		expect(await renderGradientCard(facts)).toEqual(await renderGradientCard(facts));
	});
});
