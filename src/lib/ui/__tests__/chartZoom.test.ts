import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Chart as ChartInstance } from 'chart.js';
import {
	FULL_ZOOM_SCROLL_RELEASE_DELAY_MS,
	createChartZoom,
	formatZoomLabel,
	getChartZoomLevel,
	getWheelDeltaY,
	loadZoomPlugin
} from '../chartZoom';

function fakeChart(min: number, max: number, labelCount = 101, extra: object = {}) {
	return {
		scales: { x: { min, max, getLabels: () => Array.from({ length: labelCount }, String) } },
		data: { labels: [] },
		...extra
	} as unknown as ChartInstance;
}

type ZoomOptions = NonNullable<ReturnType<typeof createChartZoom>['options']>;

function wheelStart(options: ZoomOptions) {
	return options.zoom?.onZoomStart as (ctx: { chart: ChartInstance; event: Event }) => boolean;
}

describe('chart zoom helpers', () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it('reads the wheel delta from DOM, Chart.js and Hammer events', () => {
		expect(getWheelDeltaY({ deltaY: 3 } as unknown as Event)).toBe(3);
		expect(getWheelDeltaY({ native: { deltaY: -2 } } as unknown as Event)).toBe(-2);
		expect(getWheelDeltaY({ srcEvent: { deltaY: 1 } } as unknown as Event)).toBe(1);
		expect(getWheelDeltaY({ deltaY: 0 } as unknown as Event)).toBeNull();
	});

	it('measures the zoom level from the visible part of the x axis', () => {
		expect(getChartZoomLevel(fakeChart(0, 100))).toBe(1);
		expect(getChartZoomLevel(fakeChart(0, 25))).toBe(4);
		expect(formatZoomLabel(4)).toBe('Zoom 400%');
	});

	it('does nothing when the zoom plugin has not loaded', () => {
		const onSettled = vi.fn();
		const zoom = createChartZoom({ onSettled });
		const chart = fakeChart(0, 100);

		expect(() => zoom.zoomIn(chart)).not.toThrow();
		expect(() => zoom.resetZoom(chart)).not.toThrow();
		expect(() => zoom.zoomOut(null)).not.toThrow();
		expect(onSettled).not.toHaveBeenCalled();
	});

	it('zooms and announces the level once per button press', () => {
		const onSettled = vi.fn();
		const zoomFn = vi.fn();
		const zoom = createChartZoom({ onSettled });

		zoom.zoomIn(fakeChart(0, 50, 101, { zoom: zoomFn }));
		expect(zoomFn).toHaveBeenCalledWith(1.25);
		expect(onSettled).toHaveBeenCalledWith('Zoom 200%');
	});

	it('updates the visible label on every frame but announces only when a gesture ends', () => {
		const onLevel = vi.fn();
		const onSettled = vi.fn();
		const { options } = createChartZoom({ onLevel, onSettled });
		const chart = fakeChart(0, 50);

		options.pan?.onPan?.({ chart } as never);
		options.zoom?.onZoom?.({ chart } as never);
		expect(onLevel).toHaveBeenCalledTimes(2);
		expect(onSettled).not.toHaveBeenCalled();

		options.zoom?.onZoomComplete?.({ chart } as never);
		expect(onSettled).toHaveBeenCalledTimes(1);
	});

	it('keeps wheel events on the chart briefly after zooming all the way out', () => {
		let now = 0;
		const { options, destroy } = createChartZoom({}, () => now);
		const start = wheelStart(options);
		const scrollDown = { deltaY: 5 } as unknown as Event;

		// Not zoomed: scrolling down goes to the page.
		expect(start({ chart: fakeChart(0, 100), event: scrollDown })).toBe(false);

		// Zoomed in, then back out to 100%.
		options.zoom?.onZoom?.({ chart: fakeChart(0, 50) } as never);
		options.zoom?.onZoom?.({ chart: fakeChart(0, 100) } as never);
		expect(start({ chart: fakeChart(0, 100), event: scrollDown })).toBe(true);

		now = FULL_ZOOM_SCROLL_RELEASE_DELAY_MS + 1;
		expect(start({ chart: fakeChart(0, 100), event: scrollDown })).toBe(false);
		destroy();
	});

	it('reports a failed plugin load so the controls can be hidden', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		await expect(loadZoomPlugin(() => Promise.reject(new Error('chunk gone')))).resolves.toBe(
			false
		);
		warn.mockRestore();
	});
});
