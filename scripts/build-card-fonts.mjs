/**
 * Converts the fonts used by the character share image into plain glyph
 * outline data (src/lib/server/og/fonts/*.json), so the image can be drawn at
 * runtime without parsing font files.
 *
 *   npm run card:fonts
 *
 * Re-run after changing the font list or updating the @fontsource packages.
 *
 * Each file: { u: unitsPerEm, g: { char: [advance, ops, coords] }, k: { left: { right: kerning } } }
 * `ops` is one letter per path command (M, L, Q, C, Z) and `coords` their
 * numbers in font units, y pointing down.
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'opentype.js/dist/opentype.mjs';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'src/lib/server/og/fonts');

const FONTS = [
	['league-spartan', 'latin', 700],
	['league-spartan', 'latin-ext', 700],
	...['latin', 'latin-ext', 'cyrillic', 'cyrillic-ext', 'greek'].flatMap((subset) => [
		['roboto', subset, 700],
		['roboto', subset, 400]
	])
];

mkdirSync(outDir, { recursive: true });

for (const [family, subset, weight] of FONTS) {
	const pkgDir = dirname(require.resolve(`@fontsource/${family}/package.json`));
	const file = join(pkgDir, 'files', `${family}-${subset}-${weight}-normal.woff`);
	const bytes = readFileSync(file);
	const font = parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));

	const chars = Object.keys(font.tables.cmap.glyphIndexMap)
		.map((code) => String.fromCodePoint(Number(code)))
		.filter((char) => font.charToGlyphIndex(char) > 0);

	const glyphs = {};
	const byChar = new Map();
	for (const char of chars) {
		const glyph = font.charToGlyph(char);
		byChar.set(char, glyph);
		let ops = '';
		const coords = [];
		for (const c of glyph.getPath(0, 0, font.unitsPerEm).commands) {
			ops += c.type;
			if (c.type === 'Q') coords.push(c.x1, c.y1, c.x, c.y);
			else if (c.type === 'C') coords.push(c.x1, c.y1, c.x2, c.y2, c.x, c.y);
			else if (c.type !== 'Z') coords.push(c.x, c.y);
		}
		glyphs[char] = [Math.round(glyph.advanceWidth ?? 0), ops, coords.map((n) => Math.round(n))];
	}

	const kerning = {};
	let pairs = 0;
	for (const [left, leftGlyph] of byChar) {
		for (const [right, rightGlyph] of byChar) {
			const value = font.getKerningValue(leftGlyph, rightGlyph);
			if (!value) continue;
			(kerning[left] ??= {})[right] = value;
			pairs += 1;
		}
	}

	const name = `${family}-${subset}-${weight}.json`;
	const json = JSON.stringify({ u: font.unitsPerEm, g: glyphs, k: kerning });
	writeFileSync(join(outDir, name), json);
	console.log(`${name}: ${chars.length} glyphs, ${pairs} kerning pairs, ${json.length} bytes`);

	copyFileSync(join(pkgDir, 'LICENSE'), join(outDir, `LICENSE-${family}.txt`));
}
