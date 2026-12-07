// Minimal types for the parts of opentype.js the card renderer uses.
declare module 'opentype.js/dist/opentype.mjs' {
	import type { PathCommand } from './raster';

	export interface Glyph {
		index: number;
		advanceWidth?: number;
		getPath(x: number, y: number, fontSize: number): { commands: PathCommand[] };
	}

	export interface Font {
		unitsPerEm: number;
		charToGlyphIndex(char: string): number;
		charToGlyph(char: string): Glyph;
		getKerningValue(left: Glyph, right: Glyph): number;
	}

	export function parse(buffer: ArrayBuffer): Font;
}
