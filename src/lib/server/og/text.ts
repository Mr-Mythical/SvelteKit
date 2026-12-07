/**
 * Text for the share card: glyph outlines from opentype.js, with a per-character
 * fallback chain of fonts (Latin, extended Latin, Cyrillic, Greek).
 */
import { parse, type Font, type Glyph } from 'opentype.js/dist/opentype.mjs';
import type { Canvas, Rgb } from './raster';

import spartanLatin700 from '@fontsource/league-spartan/files/league-spartan-latin-700-normal.woff?inline';
import spartanLatinExt700 from '@fontsource/league-spartan/files/league-spartan-latin-ext-700-normal.woff?inline';
import robotoLatin700 from '@fontsource/roboto/files/roboto-latin-700-normal.woff?inline';
import robotoLatinExt700 from '@fontsource/roboto/files/roboto-latin-ext-700-normal.woff?inline';
import robotoCyrillic700 from '@fontsource/roboto/files/roboto-cyrillic-700-normal.woff?inline';
import robotoCyrillicExt700 from '@fontsource/roboto/files/roboto-cyrillic-ext-700-normal.woff?inline';
import robotoGreek700 from '@fontsource/roboto/files/roboto-greek-700-normal.woff?inline';
import robotoLatin400 from '@fontsource/roboto/files/roboto-latin-400-normal.woff?inline';
import robotoLatinExt400 from '@fontsource/roboto/files/roboto-latin-ext-400-normal.woff?inline';
import robotoCyrillic400 from '@fontsource/roboto/files/roboto-cyrillic-400-normal.woff?inline';
import robotoCyrillicExt400 from '@fontsource/roboto/files/roboto-cyrillic-ext-400-normal.woff?inline';
import robotoGreek400 from '@fontsource/roboto/files/roboto-greek-400-normal.woff?inline';

export type FontStack = Font[];

function fromDataUrl(url: string): ArrayBuffer {
	const binary = atob(url.slice(url.indexOf(',') + 1));
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes.buffer;
}

let stacks: { display: FontStack; bold: FontStack; regular: FontStack } | null = null;

/** Parsed once per isolate. */
export function fontStacks() {
	if (!stacks) {
		const load = (urls: string[]) => urls.map((u) => parse(fromDataUrl(u)));
		const bold = load([
			robotoLatin700,
			robotoLatinExt700,
			robotoCyrillic700,
			robotoCyrillicExt700,
			robotoGreek700
		]);
		stacks = {
			display: [...load([spartanLatin700, spartanLatinExt700]), ...bold],
			bold,
			regular: load([
				robotoLatin400,
				robotoLatinExt400,
				robotoCyrillic400,
				robotoCyrillicExt400,
				robotoGreek400
			])
		};
	}
	return stacks;
}

interface Placed {
	font: Font;
	glyph: Glyph;
	x: number;
}

export interface TextRun {
	width: number;
	/** False when some character has no glyph in any font of the stack. */
	complete: boolean;
	draw(canvas: Canvas, x: number, baseline: number, color: Rgb, alpha?: number): void;
}

function fontFor(stack: FontStack, char: string): Font | null {
	for (const font of stack) if (font.charToGlyphIndex(char) > 0) return font;
	return null;
}

export function layoutText(text: string, stack: FontStack, size: number, tracking = 0): TextRun {
	const placed: Placed[] = [];
	let x = 0;
	let complete = true;
	let previous: Placed | null = null;
	for (const char of text) {
		let font = fontFor(stack, char);
		if (!font) {
			if (char.trim()) complete = false;
			font = stack[0];
		}
		const glyph = font.charToGlyph(char);
		const scale = size / font.unitsPerEm;
		if (previous && previous.font === font)
			x += font.getKerningValue(previous.glyph, glyph) * scale;
		const item: Placed = { font, glyph, x };
		placed.push(item);
		x += (glyph.advanceWidth ?? 0) * scale + tracking;
		previous = item;
	}
	const width = Math.max(0, x - (placed.length ? tracking : 0));
	return {
		width,
		complete,
		draw(canvas, left, baseline, color, alpha = 1) {
			for (const p of placed) {
				canvas.fillPath(p.glyph.getPath(left + p.x, baseline, size).commands, color, alpha);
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
