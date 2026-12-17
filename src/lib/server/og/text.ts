/**
 * Text for the share card, from glyph outlines prepared at build time
 * (`npm run card:fonts` → ./fonts/*.json). Nothing is parsed from font files at
 * runtime; each outline file is read with JSON.parse the first time one of
 * its characters is needed, so an ordinary card only touches the Latin files.
 */
import type { Canvas } from './raster';

import spartanLatin700 from './fonts/league-spartan-latin-700.json?raw';
import spartanLatinExt700 from './fonts/league-spartan-latin-ext-700.json?raw';
import robotoLatin700 from './fonts/roboto-latin-700.json?raw';
import robotoLatinExt700 from './fonts/roboto-latin-ext-700.json?raw';
import robotoCyrillic700 from './fonts/roboto-cyrillic-700.json?raw';
import robotoCyrillicExt700 from './fonts/roboto-cyrillic-ext-700.json?raw';
import robotoGreek700 from './fonts/roboto-greek-700.json?raw';
import robotoLatin400 from './fonts/roboto-latin-400.json?raw';
import robotoLatinExt400 from './fonts/roboto-latin-ext-400.json?raw';
import robotoCyrillic400 from './fonts/roboto-cyrillic-400.json?raw';
import robotoCyrillicExt400 from './fonts/roboto-cyrillic-ext-400.json?raw';
import robotoGreek400 from './fonts/roboto-greek-400.json?raw';

/** [advance, ops, coords] in font units, y pointing down. */
type GlyphData = [number, string, number[]];

interface FontData {
	/** Units per em. */
	u: number;
	g: Record<string, GlyphData>;
	/** Kerning by left then right character, in font units. */
	k: Record<string, Record<string, number>>;
}

class OutlineFont {
	private parsed: FontData | null = null;
	constructor(private readonly json: string) {}

	get data(): FontData {
		return (this.parsed ??= JSON.parse(this.json) as FontData);
	}
}

export type FontStack = OutlineFont[];

const fonts = (...files: string[]): FontStack => files.map((json) => new OutlineFont(json));

const bold = fonts(
	robotoLatin700,
	robotoLatinExt700,
	robotoCyrillic700,
	robotoCyrillicExt700,
	robotoGreek700
);
const stacks = {
	display: [...fonts(spartanLatin700, spartanLatinExt700), ...bold],
	bold,
	regular: fonts(
		robotoLatin400,
		robotoLatinExt400,
		robotoCyrillic400,
		robotoCyrillicExt400,
		robotoGreek400
	)
};

export function fontStacks() {
	return stacks;
}

interface Placed {
	glyph: GlyphData;
	scale: number;
	x: number;
}

export interface TextRun {
	width: number;
	/** False when some character has no glyph in any font of the stack. */
	complete: boolean;
	draw(canvas: Canvas, x: number, baseline: number, ink: number): void;
}

/**
 * True for characters no bundled font has an outline for: CJK, Hangul and
 * the rest from U+2E80 up to the byte order mark, and everything past the
 * Basic Multilingual Plane (emoji). Skipping the stack for these means a
 * Korean or Chinese name parses no glyph files at all, where looking would
 * parse every file of the stack (several hundred KB of JSON on a cold
 * isolate) only to find nothing. The text tests check the fonts still agree.
 */
export function outsideFonts(char: string): boolean {
	const code = char.codePointAt(0) ?? 0;
	return (code >= 0x2e80 && code < 0xfeff) || code > 0xffff;
}

export function layoutText(text: string, stack: FontStack, size: number, tracking = 0): TextRun {
	const placed: Placed[] = [];
	let x = 0;
	let complete = true;
	let previousFont: FontData | null = null;
	let previousChar = '';
	for (const char of text) {
		let font: FontData | null = null;
		let glyph: GlyphData | undefined;
		if (!outsideFonts(char)) {
			for (const candidate of stack) {
				glyph = candidate.data.g[char];
				if (glyph) {
					font = candidate.data;
					break;
				}
			}
		}
		if (!font || !glyph) {
			// No outline anywhere: leave a gap the width of a space.
			if (char.trim()) complete = false;
			font = stack[0].data;
			glyph = font.g[' '] ?? [font.u / 4, '', []];
		}
		const scale = size / font.u;
		if (previousFont === font) x += (font.k[previousChar]?.[char] ?? 0) * scale;
		placed.push({ glyph, scale, x });
		x += glyph[0] * scale + tracking;
		previousFont = font;
		previousChar = char;
	}
	const width = Math.max(0, x - (placed.length ? tracking : 0));
	return {
		width,
		complete,
		draw(canvas, left, baseline, ink) {
			for (const p of placed) {
				canvas.fillOutline(p.glyph[1], p.glyph[2], p.scale, left + p.x, baseline, ink);
			}
		}
	};
}

/** Largest size from `max` down to `min` that fits `maxWidth`. */
export function fitText(
	text: string,
	stack: FontStack,
	max: number,
	min: number,
	maxWidth: number
): { run: TextRun; size: number } {
	let size = max;
	let run = layoutText(text, stack, size);
	while (run.width > maxWidth && size > min) {
		size = Math.max(min, Math.floor((size * maxWidth) / run.width));
		run = layoutText(text, stack, size);
		if (size === min) break;
	}
	return { run, size };
}

/** Cut the text with an ellipsis until it fits. */
export function truncateText(
	text: string,
	stack: FontStack,
	size: number,
	maxWidth: number
): TextRun {
	let run = layoutText(text, stack, size);
	if (run.width <= maxWidth) return run;
	const chars = [...text];
	while (chars.length > 1) {
		chars.pop();
		run = layoutText(`${chars.join('').trimEnd()}…`, stack, size);
		if (run.width <= maxWidth) return run;
	}
	return run;
}
