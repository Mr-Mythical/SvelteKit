import { describe, expect, it } from 'vitest';
import { Canvas, type Rgb } from '../og/raster';

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];

/** The palette indices of one row, without the filter byte in front. */
const row = (canvas: Canvas, y: number) => [
	...canvas.data.subarray(y * (canvas.width + 1) + 1, (y + 1) * (canvas.width + 1))
];
const colour = (canvas: Canvas, index: number) => canvas.palette.slice(index * 3, index * 3 + 3);

describe('Canvas palette', () => {
	it('gives an ink a ramp up to its colour and a swatch one entry', () => {
		const canvas = new Canvas(8, 2, BLACK);
		const white = canvas.ink(WHITE);
		const red = canvas.swatch([255, 0, 0]);
		const blue = canvas.ink([0, 0, 255]);
		// Background, 42 levels of white, red, 42 levels of blue.
		expect(canvas.palette.length / 3).toBe(1 + 42 + 1 + 42);
		expect(colour(canvas, red)).toEqual([255, 0, 0]);

		canvas.fillRect(0, 0, 2, 1, white);
		canvas.fillRect(2, 0, 2, 1, blue);
		const painted = row(canvas, 0);
		expect(colour(canvas, painted[0])).toEqual([255, 255, 255]);
		expect(colour(canvas, painted[2])).toEqual([0, 0, 255]);
		expect(painted[4]).toBe(0);
	});

	it('knows a colour it was given before', () => {
		const canvas = new Canvas(4, 1, BLACK);
		expect(canvas.ink(WHITE)).toBe(canvas.ink([255, 255, 255]));
		expect(canvas.swatch([1, 2, 3])).toBe(canvas.swatch([1, 2, 3]));
		expect(canvas.palette.length / 3).toBe(1 + 42 + 1);
	});

	it('holds six inks and no seventh', () => {
		const canvas = new Canvas(4, 1, BLACK);
		for (let i = 1; i <= 6; i++) canvas.ink([i, 0, 0]);
		expect(canvas.palette.length / 3).toBeLessThanOrEqual(256);
		expect(() => canvas.ink([7, 0, 0])).toThrow('Too many colours');
	});

	it('fills what three inks leave with swatches, up to 256 entries', () => {
		const canvas = new Canvas(4, 1, BLACK);
		for (let i = 1; i <= 3; i++) canvas.ink([i, 0, 0]);
		for (let i = 0; i < 129; i++) canvas.swatch([0, i, 0]);
		expect(canvas.palette.length / 3).toBe(256);
		expect(() => canvas.swatch([0, 0, 9])).toThrow('Too many colours');
		expect(() => canvas.ink([9, 0, 0])).toThrow('Too many colours');
		// What is there already can still be asked for.
		expect(canvas.swatch([0, 5, 0])).toBe(127 + 5);
	});
});

describe('Canvas.fillRows', () => {
	it('copies one line of colours to each row', () => {
		const canvas = new Canvas(6, 4, BLACK);
		const a = canvas.swatch([10, 0, 0]);
		const b = canvas.swatch([20, 0, 0]);
		canvas.fillRows(1, 1, Uint8Array.from([a, b, 0, b]), 2);
		expect(row(canvas, 0)).toEqual([0, 0, 0, 0, 0, 0]);
		expect(row(canvas, 1)).toEqual([0, a, b, 0, b, 0]);
		expect(row(canvas, 2)).toEqual([0, a, b, 0, b, 0]);
		expect(row(canvas, 3)).toEqual([0, 0, 0, 0, 0, 0]);
	});

	it('cuts off what falls outside the canvas', () => {
		const canvas = new Canvas(4, 3, BLACK);
		const a = canvas.swatch([10, 0, 0]);
		const b = canvas.swatch([20, 0, 0]);
		const c = canvas.swatch([30, 0, 0]);
		canvas.fillRows(-1, -1, Uint8Array.from([a, b, c]), 2);
		canvas.fillRows(2, 2, Uint8Array.from([a, b, c]), 5);
		expect(row(canvas, 0)).toEqual([b, c, 0, 0]);
		expect(row(canvas, 1)).toEqual([0, 0, 0, 0]);
		expect(row(canvas, 2)).toEqual([0, 0, a, b]);
		// Nothing was written over a row's filter byte.
		for (let y = 0; y < 3; y++) expect(canvas.data[y * 5]).toBe(0);

		canvas.fillRows(9, 0, Uint8Array.from([a]), 1);
		canvas.fillRows(-5, 0, Uint8Array.from([a]), 1);
		expect(row(canvas, 0)).toEqual([b, c, 0, 0]);
	});
});
