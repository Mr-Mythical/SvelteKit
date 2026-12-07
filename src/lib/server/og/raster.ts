/**
 * A tiny palette canvas for the share image: solid rectangles and anti-aliased
 * glyph outlines on a plain background. Pure JS, no WebAssembly, and built to
 * use little CPU on Cloudflare Workers:
 *
 * - One byte per pixel. Each ink owns a ramp of palette entries from the
 *   background colour to the ink colour, so anti-aliasing is a table index
 *   and the PNG is written as a palette image without any conversion.
 * - Outlines are filled in one pass with a signed-area accumulation buffer
 *   (as in font-rs / stb_truetype): cost grows with the outline length and
 *   the glyph's bounding box, not with a supersampling factor.
 */

export type Rgb = [number, number, number];

/** Anti-aliasing steps per ink. 5 inks × 50 levels + background fit in 256 entries. */
const LEVELS = 50;
const MAX_INKS = 5;
/** Curves are split until they are within this many pixels of the true outline. */
const TOLERANCE = 0.1;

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

// Scratch coverage buffer, reused between glyphs.
let scratch = new Float32Array(64 * 64);
let scratchWidth = 0;

/** Add the signed area of one edge to the scratch buffer (coordinates relative to it). */
function accumulate(x0: number, y0: number, x1: number, y1: number, rows: number): void {
	if (y0 === y1) return;
	let dir = 1;
	if (y0 > y1) {
		dir = -1;
		let t = x0;
		x0 = x1;
		x1 = t;
		t = y0;
		y0 = y1;
		y1 = t;
	}
	const dxdy = (x1 - x0) / (y1 - y0);
	let x = x0;
	if (y0 < 0) x -= y0 * dxdy;
	const a = scratch;
	const yEnd = Math.min(rows, Math.ceil(y1));
	for (let y = Math.max(0, Math.floor(y0)); y < yEnd; y++) {
		const row = y * scratchWidth;
		const dy = Math.min(y + 1, y1) - Math.max(y, y0);
		const xNext = x + dxdy * dy;
		const d = dy * dir;
		const xa = x < xNext ? x : xNext;
		const xb = x < xNext ? xNext : x;
		const xaFloor = Math.floor(xa);
		const xbCeil = Math.ceil(xb);
		if (xbCeil <= xaFloor + 1) {
			const mid = 0.5 * (x + xNext) - xaFloor;
			a[row + xaFloor] += d - d * mid;
			a[row + xaFloor + 1] += d * mid;
		} else {
			const s = 1 / (xb - xa);
			const fa = xa - xaFloor;
			const a0 = 0.5 * s * (1 - fa) * (1 - fa);
			const fb = xb - xbCeil + 1;
			const am = 0.5 * s * fb * fb;
			a[row + xaFloor] += d * a0;
			if (xbCeil === xaFloor + 2) {
				a[row + xaFloor + 1] += d * (1 - a0 - am);
			} else {
				const a1 = s * (1.5 - fa);
				a[row + xaFloor + 1] += d * (a1 - a0);
				for (let xi = xaFloor + 2; xi < xbCeil - 1; xi++) a[row + xi] += d * s;
				const a2 = a1 + (xbCeil - xaFloor - 3) * s;
				a[row + xbCeil - 1] += d * (1 - a2 - am);
			}
			a[row + xbCeil] += d * am;
		}
		x = xNext;
	}
}

export class Canvas {
	readonly width: number;
	readonly height: number;
	/**
	 * Palette indices in PNG scanline layout: each row is one filter byte (0)
	 * followed by `width` pixels, so the encoder can compress it as it is.
	 */
	readonly data: Uint8Array;
	/** RGB triples; entry 0 is the background. */
	readonly palette: number[];
	private readonly background: Rgb;
	private readonly inks = new Map<string, number>();

	constructor(width: number, height: number, background: Rgb) {
		this.width = width;
		this.height = height;
		this.background = background;
		this.data = new Uint8Array((width + 1) * height);
		this.palette = [...background];
	}

	/** Register a colour and return its ink id (the palette index before its ramp). */
	ink(color: Rgb): number {
		const key = color.join(',');
		const known = this.inks.get(key);
		if (known !== undefined) return known;
		if (this.inks.size >= MAX_INKS) throw new Error('Too many colours for one card');
		const base = this.inks.size * LEVELS;
		for (let level = 1; level <= LEVELS; level++) {
			const t = level / LEVELS;
			for (let c = 0; c < 3; c++) {
				this.palette.push(Math.round(this.background[c] + (color[c] - this.background[c]) * t));
			}
		}
		this.inks.set(key, base);
		return base;
	}

	/** Solid rectangle on whole pixels (bars, rules). */
	fillRect(x: number, y: number, w: number, h: number, ink: number): void {
		const x0 = Math.max(0, Math.round(x));
		const y0 = Math.max(0, Math.round(y));
		const x1 = Math.min(this.width, Math.round(x + w));
		const y1 = Math.min(this.height, Math.round(y + h));
		if (x1 <= x0) return;
		for (let py = y0; py < y1; py++) {
			const row = py * (this.width + 1) + 1;
			this.data.fill(ink + LEVELS, row + x0, row + x1);
		}
	}

	/**
	 * Fill one outline: `ops` holds a letter per command (M, L, Q, C, Z) and
	 * `coords` their numbers, scaled by `scale` and placed at (ox, oy).
	 */
	fillOutline(
		ops: string,
		coords: ArrayLike<number>,
		scale: number,
		ox: number,
		oy: number,
		ink: number
	): void {
		if (coords.length < 6) return;
		let minX = Infinity;
		let minY = Infinity;
		let maxX = -Infinity;
		let maxY = -Infinity;
		for (let i = 0; i < coords.length; i += 2) {
			const cx = coords[i];
			const cy = coords[i + 1];
			if (cx < minX) minX = cx;
			if (cx > maxX) maxX = cx;
			if (cy < minY) minY = cy;
			if (cy > maxY) maxY = cy;
		}
		// Buffer origin and size in pixels; control points bound the curves.
		const left = Math.floor(ox + minX * scale);
		const top = Math.floor(oy + minY * scale);
		const cols = Math.ceil(ox + maxX * scale) - left + 2;
		const rows = Math.ceil(oy + maxY * scale) - top + 1;
		if (left >= this.width || top >= this.height || left + cols <= 0 || top + rows <= 0) return;
		if (scratch.length < cols * rows) scratch = new Float32Array(cols * rows * 2);
		scratch.fill(0, 0, cols * rows);
		scratchWidth = cols;

		const tx = ox - left;
		const ty = oy - top;
		let x = 0;
		let y = 0;
		let startX = 0;
		let startY = 0;
		let c = 0;
		for (let i = 0; i < ops.length; i++) {
			const op = ops.charCodeAt(i);
			if (op === 77 /* M */) {
				if (x !== startX || y !== startY) accumulate(x, y, startX, startY, rows);
				x = startX = coords[c++] * scale + tx;
				y = startY = coords[c++] * scale + ty;
			} else if (op === 76 /* L */) {
				const ex = coords[c++] * scale + tx;
				const ey = coords[c++] * scale + ty;
				accumulate(x, y, ex, ey, rows);
				x = ex;
				y = ey;
			} else if (op === 81 /* Q */) {
				const qx = coords[c++] * scale + tx;
				const qy = coords[c++] * scale + ty;
				const ex = coords[c++] * scale + tx;
				const ey = coords[c++] * scale + ty;
				const dev = Math.hypot(x - 2 * qx + ex, y - 2 * qy + ey);
				const n = Math.min(16, Math.max(1, Math.ceil(Math.sqrt(dev / (4 * TOLERANCE)))));
				let px = x;
				let py = y;
				for (let k = 1; k <= n; k++) {
					const t = k / n;
					const u = 1 - t;
					const nx = u * u * x + 2 * u * t * qx + t * t * ex;
					const ny = u * u * y + 2 * u * t * qy + t * t * ey;
					accumulate(px, py, nx, ny, rows);
					px = nx;
					py = ny;
				}
				x = ex;
				y = ey;
			} else if (op === 67 /* C */) {
				const ax = coords[c++] * scale + tx;
				const ay = coords[c++] * scale + ty;
				const bx = coords[c++] * scale + tx;
				const by = coords[c++] * scale + ty;
				const ex = coords[c++] * scale + tx;
				const ey = coords[c++] * scale + ty;
				const dev = Math.max(
					Math.hypot(x - 2 * ax + bx, y - 2 * ay + by),
					Math.hypot(ax - 2 * bx + ex, ay - 2 * by + ey)
				);
				const n = Math.min(16, Math.max(1, Math.ceil(Math.sqrt((0.75 * dev) / TOLERANCE))));
				let px = x;
				let py = y;
				for (let k = 1; k <= n; k++) {
					const t = k / n;
					const u = 1 - t;
					const nx = u * u * u * x + 3 * u * u * t * ax + 3 * u * t * t * bx + t * t * t * ex;
					const ny = u * u * u * y + 3 * u * u * t * ay + 3 * u * t * t * by + t * t * t * ey;
					accumulate(px, py, nx, ny, rows);
					px = nx;
					py = ny;
				}
				x = ex;
				y = ey;
			} else {
				// Z
				if (x !== startX || y !== startY) accumulate(x, y, startX, startY, rows);
				x = startX;
				y = startY;
			}
		}
		if (x !== startX || y !== startY) accumulate(x, y, startX, startY, rows);

		// Running sum of each row is the coverage; write it as a palette level.
		const data = this.data;
		const stride = this.width + 1;
		const rowFrom = Math.max(0, -top);
		const rowTo = Math.min(rows, this.height - top);
		const colTo = Math.min(cols, this.width - left);
		for (let r = rowFrom; r < rowTo; r++) {
			let sum = 0;
			const src = r * cols;
			const dst = (top + r) * stride + 1 + left;
			for (let k = 0; k < colTo; k++) {
				sum += scratch[src + k];
				const coverage = sum < 0 ? -sum : sum;
				if (coverage < 0.01 || left + k < 0) continue;
				let level = Math.round((coverage > 1 ? 1 : coverage) * LEVELS);
				if (level === 0) continue;
				const existing = data[dst + k];
				if (existing > ink && existing <= ink + LEVELS) {
					// Same ink already here (neighbouring glyph edge): add up.
					level = Math.min(LEVELS, existing - ink + level);
				} else if (existing !== 0 && level < LEVELS / 2) {
					continue;
				}
				data[dst + k] = ink + level;
			}
		}
	}
}
