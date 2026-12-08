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

const character = (name: string, score: number | null) => ({
	name,
	href: `/character/eu/tarren-mill/${name.toLowerCase()}`,
	score
});

const profile: Parameters<typeof gradientCardFacts>[0] = {
	battletag: 'Thrall#1234',
	characters: [
		character('Thrall', 3250.4),
		character('Jaina', 2900),
		character('Rexxar', 2100),
		character('Velen', null)
	],
	main: '/character/eu/tarren-mill/jaina'
};

const BG = [0x11, 0x0a, 0x0b];
const FG = [0xff, 0xfa, 0xf5];
const BAR = { left: 72, width: 1056, top: 456, height: 84 };

describe('gradientCardFacts', () => {
	it('says who the profile is of and what its characters light', () => {
		const facts = gradientCardFacts(profile, bar)!;
		expect(facts).toMatchObject({
			name: 'Thrall',
			number: '#1234',
			meta: '4 max-level characters · highest score 3,250 · main Jaina'
		});
		expect(facts.score).toMatch(/^\d+\.\d$/);
		expect(Number(facts.score)).toBeGreaterThan(0);
		// One mark for each character with a score.
		expect(facts.shape.marks).toHaveLength(3);
		expect(facts.shape.parts.length).toBeGreaterThan(0);
	});

	it('leaves out a main that is not among the characters shown', () => {
		const hiddenMain = { ...profile, main: '/character/eu/tarren-mill/valeera' };
		expect(gradientCardFacts(hiddenMain, bar)!.meta).toBe(
			'4 max-level characters · highest score 3,250'
		);
		expect(gradientCardFacts({ ...profile, main: null }, bar)!.meta).not.toContain('main');
	});

	it('has words for an account without scores or without characters', () => {
		const unscored = gradientCardFacts(
			{ battletag: 'Thrall#1234', characters: [character('Velen', null)], main: null },
			bar
		)!;
		expect(unscored.meta).toBe('1 max-level character · no Mythic+ score this season yet');
		expect(unscored.score).toBe('0.0');
		expect(unscored.shape.parts).toEqual([]);

		const empty = gradientCardFacts({ battletag: 'Thrall#1234', characters: [], main: null }, bar)!;
		expect(empty.meta).toBe('No max-level characters yet');
	});

	it('has nothing for text that is not a BattleTag', () => {
		expect(gradientCardFacts({ ...profile, battletag: 'Thrall' }, bar)).toBeNull();
	});
});

describe('gradientCardKey', () => {
	const key = (changes: Partial<typeof profile> = {}, colours: GradientBar = bar) =>
		gradientCardKey(gradientCardFacts({ ...profile, ...changes }, colours)!);

	it('stays the same for the same picture', () => {
		expect(key()).toBe(key());
		expect(key()).toMatch(/^[0-9a-z]+$/);
	});

	it('changes with anything the picture shows', () => {
		const known = key();
		expect(key({ battletag: 'Thrall#1235' })).not.toBe(known);
		expect(key({ main: null })).not.toBe(known);
		// A character that is no longer shown: one fewer, and no mark for it.
		expect(key({ characters: profile.characters.slice(0, 3) })).not.toBe(known);
		expect(
			key({ characters: [character('Thrall', 3300), ...profile.characters.slice(1)] })
		).not.toBe(known);
		const moved = gradientBar([[3600, 'ff8000'], ...TIERS.slice(1)]) as GradientBar;
		const recoloured = gradientBar([[3500, 'ff8001'], ...TIERS.slice(1)]) as GradientBar;
		expect(key({}, moved)).not.toBe(known);
		expect(key({}, recoloured)).not.toBe(known);
	});
});

describe('renderGradientCard', () => {
	const xAt = (place: number) => BAR.left + Math.floor(place * BAR.width);

	it('draws a valid 1200×630 palette PNG', async () => {
		const png = await renderGradientCard(gradientCardFacts(profile, bar)!);
		expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
		const image = decodePng(png);
		expect(image).toMatchObject({ width: 1200, height: 630, colourType: 3 });
		expect(image.palette.length % 3).toBe(0);
		expect(image.palette.length).toBeLessThanOrEqual(256 * 3);
		expect(image.rows.length).toBe((1200 + 1) * 630);
		expect(image.colourAt(1150, 300)).toEqual(BG);

		// The BattleTag's name is drawn in the text colour.
		let namePixels = 0;
		for (let y = 120; y < 200; y++) {
			for (let x = 72; x < 400; x++) {
				const [r, g, b] = image.colourAt(x, y);
				if (r === FG[0] && g === FG[1] && b === FG[2]) namePixels++;
			}
		}
		expect(namePixels).toBeGreaterThan(1000);
	});

	it('lights the parts the characters light and dims the rest', async () => {
		const facts = gradientCardFacts(profile, bar)!;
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
		const together = [3400, 3390, 3380].map((score, i) => character(`Alt${i}`, score));
		const facts = gradientCardFacts({ ...profile, characters: together }, bar)!;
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
		const full = Array.from({ length: 40 }, (_, i) => character(`Alt${i}`, 3600 - i * 80));
		const scattered = [3500, 2600, 1700, 800, 300].map((score, i) => character(`Alt${i}`, score));
		for (const characters of [full, scattered, []]) {
			const facts = gradientCardFacts({ battletag: 'Thrall#1234', characters, main: null }, bar)!;
			const image = decodePng(await renderGradientCard(facts));
			expect(image.palette.length).toBeLessThanOrEqual(256 * 3);
			expect(image.rows.length).toBe((1200 + 1) * 630);
		}
	});

	it('draws long BattleTags and names in other alphabets', async () => {
		for (const battletag of ['Абвгдежзийкл#123456', 'Ωμέγα#2145', 'Ålvä#1234']) {
			const png = await renderGradientCard(gradientCardFacts({ ...profile, battletag }, bar)!);
			expect(png.length).toBeGreaterThan(5000);
		}
	});
});
