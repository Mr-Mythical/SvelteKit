import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fitText, fontStacks, layoutText, outsideFonts, truncateText } from '../og/text';

const fontsDir = resolve(process.cwd(), 'src/lib/server/og/fonts') + '/';

describe('outsideFonts', () => {
	it('matches no character any bundled font has an outline for', () => {
		const files = readdirSync(fontsDir).filter((f) => f.endsWith('.json'));
		expect(files.length).toBeGreaterThan(0);
		for (const file of files) {
			const font = JSON.parse(readFileSync(`${fontsDir}${file}`, 'utf8')) as {
				g: Record<string, unknown>;
			};
			const drawn = Object.keys(font.g).filter(outsideFonts);
			expect(drawn, file).toEqual([]);
		}
	});

	it('matches Korean, Chinese and emoji, and not Latin, Cyrillic or Greek', () => {
		for (const char of ['하', '天', '😀']) expect(outsideFonts(char)).toBe(true);
		for (const char of ['a', 'Å', 'Ж', 'Ω', '…']) expect(outsideFonts(char)).toBe(false);
	});
});

describe('layoutText', () => {
	it('is incomplete when a character has no outline, and leaves a gap for it', () => {
		const { regular } = fontStacks();
		const latin = layoutText('ab', regular, 30);
		expect(latin.complete).toBe(true);
		const mixed = layoutText('a하b', regular, 30);
		expect(mixed.complete).toBe(false);
		expect(mixed.width).toBeGreaterThan(latin.width);
	});
});

describe('fitText', () => {
	it('keeps the largest size that fits, and stops at the minimum', () => {
		const { display } = fontStacks();
		const roomy = fitText('Name', display, 100, 40, 10_000);
		expect(roomy.size).toBe(100);
		const tight = fitText('A rather long character name', display, 100, 40, 600);
		expect(tight.size).toBeLessThan(100);
		expect(tight.size).toBeGreaterThanOrEqual(40);
		expect(tight.run.width).toBeLessThanOrEqual(600);
		const tiny = fitText('A rather long character name', display, 100, 40, 10);
		expect(tiny.size).toBe(40);
	});
});

describe('truncateText', () => {
	it('returns the whole text when it fits', () => {
		const { regular } = fontStacks();
		const whole = layoutText('Short line', regular, 30);
		expect(truncateText('Short line', regular, 30, 10_000).width).toBe(whole.width);
	});

	it('cuts with an ellipsis until it fits', () => {
		const { regular } = fontStacks();
		const run = truncateText('A line far too long for the space it is given', regular, 30, 200);
		expect(run.width).toBeLessThanOrEqual(200);
		expect(run.width).toBeGreaterThan(0);
	});
});
