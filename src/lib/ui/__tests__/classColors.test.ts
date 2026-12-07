import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { classColors, classColorVar, classSlug, getClassColor } from '../classColors';

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, '../../../app.css'), 'utf8');

/** The declarations of the first `<selector> {` block in app.css. */
function block(selector: string): string {
	const start = css.indexOf(`${selector} {`);
	if (start < 0) throw new Error(`no ${selector} block`);
	return css.slice(start, css.indexOf('}', start));
}

function variable(body: string, name: string): string | null {
	return body.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1].trim() ?? null;
}

function hexToRgb(hex: string): number[] {
	return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
}

/** `0 60% 95%` (the theme's HSL triplets) to sRGB in 0..1. */
function hslToRgb(triplet: string): number[] {
	const [h, s, l] = triplet.split(/\s+/).map((part) => parseFloat(part));
	const sat = s / 100;
	const light = l / 100;
	const k = (n: number) => (n + h / 30) % 12;
	const a = sat * Math.min(light, 1 - light);
	return [0, 8, 4].map((n) => light - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)));
}

function luminance(rgb: number[]): number {
	const [r, g, b] = rgb.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: number[], b: number[]): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
}

describe('class colour lookups', () => {
	it('match class names in any spelling', () => {
		expect(getClassColor('Death Knight')).toBe('#C41E3A');
		expect(getClassColor('demon-hunter')).toBe('#A330C9');
		expect(classColorVar('DEATHKNIGHT')).toBe('var(--class-death-knight)');
		expect(classColorVar('Demon Hunter')).toBe('var(--class-demon-hunter)');
		expect(classColorVar('mage')).toBe('var(--class-mage)');
	});

	it('fall back for unknown or missing classes', () => {
		expect(classColorVar('Tinker', 'currentColor')).toBe('currentColor');
		expect(classColorVar(null)).toBe('inherit');
		expect(getClassColor(undefined, '#fff')).toBe('#fff');
	});
});

describe('class colours in app.css', () => {
	const light = block(':root');
	const dark = block('.dark');
	const surfaces = {
		card: hslToRgb(variable(light, 'card')!),
		background: hslToRgb(variable(light, 'background')!)
	};

	it.each(Object.entries(classColors))('%s is the official colour in dark mode', (key, hex) => {
		expect(variable(dark, `class-${classSlug(key)}`)?.toUpperCase()).toBe(hex.toUpperCase());
	});

	it.each(Object.keys(classColors))('%s reads at 4.5:1 or better in light mode', (key) => {
		const value = variable(light, `class-${classSlug(key)}`);
		expect(value).toMatch(/^#[0-9a-f]{6}$/i);
		const rgb = hexToRgb(value!);
		expect(contrast(rgb, surfaces.card)).toBeGreaterThanOrEqual(4.5);
		expect(contrast(rgb, surfaces.background)).toBeGreaterThanOrEqual(4.5);
	});
});
