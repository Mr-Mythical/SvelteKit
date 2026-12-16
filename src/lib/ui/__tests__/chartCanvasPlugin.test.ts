import { describe, expect, it, vi } from 'vitest';
import { backgroundColorPlugin } from '../chartCanvasPlugin';

/** A context that records the points of the path drawn and the area cleared. */
function recordingContext() {
	const points: [number, number][] = [];
	const at = (x: number, y: number) => points.push([x, y]);
	const ctx = {
		lineWidth: 1,
		fillStyle: '',
		strokeStyle: '',
		save: vi.fn(),
		restore: vi.fn(),
		clearRect: vi.fn(),
		beginPath: vi.fn(),
		closePath: vi.fn(),
		fill: vi.fn(),
		stroke: vi.fn(),
		moveTo: vi.fn(at),
		lineTo: vi.fn(at),
		quadraticCurveTo: vi.fn((cx: number, cy: number, x: number, y: number) => {
			at(cx, cy);
			at(x, y);
		})
	};
	return { ctx: ctx as unknown as CanvasRenderingContext2D, points, raw: ctx };
}

describe('backgroundColorPlugin', () => {
	it('draws in CSS pixels, inside the chart, whatever the canvas backing size', () => {
		const { ctx, points, raw } = recordingContext();
		// A 2x screen: the canvas element is twice the chart's CSS size.
		const canvas = { width: 800, height: 600 } as HTMLCanvasElement;
		backgroundColorPlugin.beforeDraw({ ctx, width: 400, height: 300, canvas } as never);

		const half = raw.lineWidth / 2;
		const xs = points.map(([x]) => x);
		const ys = points.map(([, y]) => y);
		// The stroke reaches lineWidth / 2 beyond the path; all of it stays on the chart.
		expect(Math.min(...xs) - half).toBeGreaterThanOrEqual(0);
		expect(Math.min(...ys) - half).toBeGreaterThanOrEqual(0);
		expect(Math.max(...xs) + half).toBeLessThanOrEqual(400);
		expect(Math.max(...ys) + half).toBeLessThanOrEqual(300);
		// And the same gap on every side.
		expect(Math.min(...xs)).toBe(400 - Math.max(...xs));
		expect(Math.min(...ys)).toBe(300 - Math.max(...ys));
		expect(raw.clearRect).toHaveBeenCalledWith(0, 0, 400, 300);
		expect(raw.fill).toHaveBeenCalled();
	});
});
