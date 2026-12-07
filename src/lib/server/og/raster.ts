/**
 * A tiny RGB canvas: anti-aliased fills of vector paths (glyph outlines,
 * rounded rectangles) with the nonzero rule. Pure JS so it runs the same in
 * Node and in Cloudflare Workers, with no WebAssembly.
 */

export type Rgb = [number, number, number];

export interface PathCommand {
	type: 'M' | 'L' | 'Q' | 'C' | 'Z';
	x?: number;
	y?: number;
	x1?: number;
	y1?: number;
	x2?: number;
	y2?: number;
}

/** Sub-scanlines per pixel row; horizontal coverage is exact. */
const SAMPLES = 4;
const CURVE_STEPS = 10;

export function hexToRgb(hex: string): Rgb {
	const value = hex.replace('#', '');
	const full =
		value.length === 3
			? value
					.split('')
					.map((c) => c + c)
					.join('')
			: value;
	const n = parseInt(full.slice(0, 6), 16);
	return Number.isNaN(n) ? [255, 255, 255] : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Flatten a path into closed polygons. */
export function flatten(commands: PathCommand[]): number[][] {
	const polygons: number[][] = [];
	let current: number[] = [];
	let x = 0;
	let y = 0;
	let startX = 0;
	let startY = 0;

	const close = () => {
		if (current.length >= 6) polygons.push(current);
		current = [];
	};

	for (const c of commands) {
		switch (c.type) {
			case 'M':
				close();
				x = startX = c.x ?? 0;
				y = startY = c.y ?? 0;
				current.push(x, y);
				break;
			case 'L':
				x = c.x ?? x;
				y = c.y ?? y;
				current.push(x, y);
				break;
			case 'Q': {
				const [cx, cy, ex, ey] = [c.x1 ?? x, c.y1 ?? y, c.x ?? x, c.y ?? y];
				for (let i = 1; i <= CURVE_STEPS; i++) {
					const t = i / CURVE_STEPS;
					const u = 1 - t;
					current.push(
						u * u * x + 2 * u * t * cx + t * t * ex,
						u * u * y + 2 * u * t * cy + t * t * ey
					);
				}
				x = ex;
				y = ey;
				break;
			}
			case 'C': {
				const [ax, ay, bx, by, ex, ey] = [
					c.x1 ?? x,
					c.y1 ?? y,
					c.x2 ?? x,
					c.y2 ?? y,
					c.x ?? x,
					c.y ?? y
				];
				for (let i = 1; i <= CURVE_STEPS; i++) {
					const t = i / CURVE_STEPS;
					const u = 1 - t;
					current.push(
						u * u * u * x + 3 * u * u * t * ax + 3 * u * t * t * bx + t * t * t * ex,
						u * u * u * y + 3 * u * u * t * ay + 3 * u * t * t * by + t * t * t * ey
					);
				}
				x = ex;
				y = ey;
				break;
			}
			case 'Z':
				x = startX;
				y = startY;
				close();
				break;
		}
	}
	close();
	return polygons;
}

export class Canvas {
	readonly width: number;
	readonly height: number;
	/** RGB, row-major. */
	readonly pixels: Uint8Array;

	constructor(width: number, height: number, background: Rgb) {
		this.width = width;
		this.height = height;
		this.pixels = new Uint8Array(width * height * 3);
		for (let i = 0; i < this.pixels.length; i += 3) {
			this.pixels[i] = background[0];
			this.pixels[i + 1] = background[1];
			this.pixels[i + 2] = background[2];
		}
	}

	/** Axis-aligned rectangle on whole pixels (lines, bars). */
	fillRect(x: number, y: number, w: number, h: number, color: Rgb, alpha = 1): void {
		const x0 = Math.max(0, Math.round(x));
		const y0 = Math.max(0, Math.round(y));
		const x1 = Math.min(this.width, Math.round(x + w));
		const y1 = Math.min(this.height, Math.round(y + h));
		for (let py = y0; py < y1; py++) {
			for (let px = x0; px < x1; px++) this.blend((py * this.width + px) * 3, color, alpha);
		}
	}

	fillRoundRect(x: number, y: number, w: number, h: number, r: number, color: Rgb, alpha = 1) {
		const k = 0.5523 * r;
		this.fillPath(
			[
				{ type: 'M', x: x + r, y },
				{ type: 'L', x: x + w - r, y },
				{ type: 'C', x1: x + w - r + k, y1: y, x2: x + w, y2: y + r - k, x: x + w, y: y + r },
				{ type: 'L', x: x + w, y: y + h - r },
				{
					type: 'C',
					x1: x + w,
					y1: y + h - r + k,
					x2: x + w - r + k,
					y2: y + h,
					x: x + w - r,
					y: y + h
				},
				{ type: 'L', x: x + r, y: y + h },
				{ type: 'C', x1: x + r - k, y1: y + h, x2: x, y2: y + h - r + k, x, y: y + h - r },
				{ type: 'L', x, y: y + r },
				{ type: 'C', x1: x, y1: y + r - k, x2: x + r - k, y2: y, x: x + r, y },
				{ type: 'Z' }
			],
			color,
			alpha
		);
	}

	/** Fill a path with the nonzero winding rule, anti-aliased. */
	fillPath(commands: PathCommand[], color: Rgb, alpha = 1): void {
		const edges: number[] = []; // x0, y0, x1, y1, dir
		let minX = Infinity;
		let minY = Infinity;
		let maxX = -Infinity;
		let maxY = -Infinity;
		for (const poly of flatten(commands)) {
			const n = poly.length / 2;
			for (let i = 0; i < n; i++) {
				const ax = poly[i * 2];
				const ay = poly[i * 2 + 1];
				const bx = poly[((i + 1) % n) * 2];
				const by = poly[((i + 1) % n) * 2 + 1];
				minX = Math.min(minX, ax);
				maxX = Math.max(maxX, ax);
				minY = Math.min(minY, ay);
				maxY = Math.max(maxY, ay);
				if (ay === by) continue;
				if (ay < by) edges.push(ax, ay, bx, by, 1);
				else edges.push(bx, by, ax, ay, -1);
			}
		}
		if (edges.length === 0) return;

		const left = Math.max(0, Math.floor(minX));
		const right = Math.min(this.width, Math.ceil(maxX) + 1);
		const top = Math.max(0, Math.floor(minY));
		const bottom = Math.min(this.height, Math.ceil(maxY) + 1);
		if (left >= right || top >= bottom) return;

		const span = right - left;
		const coverage = new Float32Array(span + 1);
		const crossings: { x: number; dir: number }[] = [];
		const step = 1 / SAMPLES;

		for (let py = top; py < bottom; py++) {
			coverage.fill(0);
			let any = false;
			for (let s = 0; s < SAMPLES; s++) {
				const sy = py + (s + 0.5) * step;
				crossings.length = 0;
				for (let e = 0; e < edges.length; e += 5) {
					const y0 = edges[e + 1];
					const y1 = edges[e + 3];
					if (sy < y0 || sy >= y1) continue;
					const x0 = edges[e];
					const x = x0 + ((sy - y0) * (edges[e + 2] - x0)) / (y1 - y0);
					crossings.push({ x, dir: edges[e + 4] });
				}
				if (crossings.length < 2) continue;
				crossings.sort((a, b) => a.x - b.x);
				let winding = 0;
				for (let i = 0; i < crossings.length - 1; i++) {
					winding += crossings[i].dir;
					if (winding === 0) continue;
					const xa = Math.max(left, crossings[i].x) - left;
					const xb = Math.min(right, crossings[i + 1].x) - left;
					if (xb <= xa) continue;
					any = true;
					const ia = Math.floor(xa);
					const ib = Math.floor(xb);
					if (ia === ib) {
						coverage[ia] += (xb - xa) * step;
					} else {
						coverage[ia] += (ia + 1 - xa) * step;
						for (let k = ia + 1; k < ib; k++) coverage[k] += step;
						if (ib < coverage.length) coverage[ib] += (xb - ib) * step;
					}
				}
			}
			if (!any) continue;
			const row = py * this.width;
			for (let k = 0; k < span; k++) {
				const c = coverage[k];
				if (c <= 0.002) continue;
				this.blend((row + left + k) * 3, color, Math.min(1, c) * alpha);
			}
		}
	}

	private blend(i: number, color: Rgb, a: number): void {
		const p = this.pixels;
		p[i] = p[i] + (color[0] - p[i]) * a + 0.5;
		p[i + 1] = p[i + 1] + (color[1] - p[i + 1]) * a + 0.5;
		p[i + 2] = p[i + 2] + (color[2] - p[i + 2]) * a + 0.5;
	}
}
