/**
 * Zoom and pan handling shared by the raid charts (boss average chart and
 * log damage chart).
 *
 * chartjs-plugin-zoom touches `window` when it loads, so it is imported on
 * the client only, after mount. Until it has loaded (or if the chunk fails,
 * for example in a tab left open across a deploy) the chart has no
 * `zoom`/`resetZoom` methods, so every call here checks for them first.
 */
import { Chart as ChartJS } from 'chart.js';
import type { PluginOptionsByType } from 'chart.js';
import type {} from 'chartjs-plugin-zoom';

export type ZoomPluginOptions = PluginOptionsByType<'line'>['zoom'];

/**
 * The parts of a Chart.js chart these helpers read. Structural, so a chart of
 * any type and data shape can be passed in.
 */
export interface ZoomableChart {
	scales?: { x?: { min?: unknown; max?: unknown; getLabels?: () => unknown[] } };
	data: { labels?: unknown[] };
}

/**
 * After the chart is zoomed all the way out, wheel events keep going to the
 * chart for this long, so the rest of a scroll gesture does not suddenly
 * scroll the page.
 */
export const FULL_ZOOM_SCROLL_RELEASE_DELAY_MS = 1000;

/** Zoom levels within this of 1 count as fully zoomed out. */
const FULL_ZOOM_EPSILON = 0.001;

type WheelLikeEvent = {
	deltaY?: number;
	native?: { deltaY?: number };
	srcEvent?: { deltaY?: number };
};

function finiteNonZero(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value) && value !== 0;
}

/** Reads the wheel delta from a DOM, Chart.js or Hammer event. */
export function getWheelDeltaY(event: Event): number | null {
	const wheelEvent = event as WheelLikeEvent;
	if (finiteNonZero(wheelEvent.deltaY)) return wheelEvent.deltaY;
	if (finiteNonZero(wheelEvent.native?.deltaY)) return wheelEvent.native.deltaY;
	if (finiteNonZero(wheelEvent.srcEvent?.deltaY)) return wheelEvent.srcEvent.deltaY;
	return null;
}

/** How far the x axis is zoomed in: 1 is the whole fight. */
export function getChartZoomLevel(chart: ZoomableChart): number {
	const xScale = chart.scales?.x;
	const scaleLabels =
		typeof xScale?.getLabels === 'function' ? xScale.getLabels() : chart.data.labels;
	const labelCount = Array.isArray(scaleLabels) ? scaleLabels.length : 0;
	const fullRange = Math.max(1, labelCount - 1);
	const visibleMin = typeof xScale?.min === 'number' ? xScale.min : 0;
	const visibleMax = typeof xScale?.max === 'number' ? xScale.max : fullRange;
	const visibleRange = Math.max(1, visibleMax - visibleMin);
	const zoomLevel = fullRange / visibleRange;
	return Number.isFinite(zoomLevel) && zoomLevel > 0 ? Math.max(1, zoomLevel) : 1;
}

export function formatZoomLabel(zoomLevel: number): string {
	return `Zoom ${Math.max(100, Math.round(zoomLevel * 100))}%`;
}

type ZoomMethods = {
	zoom?: (amount: number) => void;
	resetZoom?: () => void;
};

let zoomPluginPromise: Promise<boolean> | null = null;

/**
 * Loads and registers chartjs-plugin-zoom once per page. Resolves to false
 * when the chunk cannot be loaded, so callers can hide the zoom controls.
 */
export function loadZoomPlugin(
	importPlugin: () => Promise<{ default: Parameters<typeof ChartJS.register>[0] }> = () =>
		import('chartjs-plugin-zoom')
): Promise<boolean> {
	zoomPluginPromise ??= importPlugin().then(
		(module) => {
			ChartJS.register(module.default);
			return true;
		},
		(err: unknown) => {
			console.warn('[chartZoom] zoom plugin failed to load', err);
			// Let a later chart try again.
			zoomPluginPromise = null;
			return false;
		}
	);
	return zoomPluginPromise;
}

export interface ChartZoomCallbacks {
	/** Called on every pan or zoom frame with the text for the visible label. */
	onLevel?: (label: string) => void;
	/**
	 * Called once a pan or zoom gesture has finished, and after a button press.
	 * Use it for anything a screen reader announces, so dragging does not
	 * queue an announcement per frame.
	 */
	onSettled?: (label: string) => void;
}

export interface ChartZoomController {
	/** The `plugins.zoom` options for the chart. */
	readonly options: ZoomPluginOptions;
	zoomIn(chart: ZoomableChart | null | undefined): void;
	zoomOut(chart: ZoomableChart | null | undefined): void;
	resetZoom(chart: ZoomableChart | null | undefined): void;
	/** Clears the pending timer; call from onDestroy. */
	destroy(): void;
}

export function createChartZoom(
	callbacks: ChartZoomCallbacks = {},
	now: () => number = Date.now
): ChartZoomController {
	let fullZoomScrollReleaseUntil = 0;
	let releaseTimeout: ReturnType<typeof setTimeout> | undefined;
	let lastZoomLevel = 1;

	function holdFullZoomScrollRelease() {
		fullZoomScrollReleaseUntil = now() + FULL_ZOOM_SCROLL_RELEASE_DELAY_MS;
		if (releaseTimeout) clearTimeout(releaseTimeout);
		releaseTimeout = setTimeout(() => {
			fullZoomScrollReleaseUntil = 0;
			releaseTimeout = undefined;
		}, FULL_ZOOM_SCROLL_RELEASE_DELAY_MS);
	}

	/** Tracks the zoom level on every frame; returns the label text. */
	function track(chart: ZoomableChart): string {
		const level = getChartZoomLevel(chart);
		if (lastZoomLevel > 1 + FULL_ZOOM_EPSILON && level <= 1 + FULL_ZOOM_EPSILON) {
			holdFullZoomScrollRelease();
		}
		lastZoomLevel = level;
		const label = formatZoomLabel(level);
		callbacks.onLevel?.(label);
		return label;
	}

	function settle(chart: ZoomableChart) {
		callbacks.onSettled?.(track(chart));
	}

	function shouldStartWheelZoom({ chart, event }: { chart: ZoomableChart; event: Event }) {
		const deltaY = getWheelDeltaY(event);
		if (deltaY === null) return true;
		const isZoomingOut = deltaY >= 0;
		const isChartZoomed = getChartZoomLevel(chart) > 1 + FULL_ZOOM_EPSILON;
		// Fully zoomed out and still scrolling down: let the page scroll,
		// unless the chart has only just reached full zoom.
		if (isZoomingOut && !isChartZoomed) return now() < fullZoomScrollReleaseUntil;
		return true;
	}

	function callZoom(chart: ZoomableChart | null | undefined, amount: number) {
		const zoom = (chart as (ZoomableChart & ZoomMethods) | null | undefined)?.zoom;
		if (!chart || typeof zoom !== 'function') return;
		zoom.call(chart, amount);
		settle(chart);
	}

	const options: ZoomPluginOptions = {
		pan: {
			enabled: true,
			mode: 'x',
			onPan: ({ chart }) => void track(chart),
			onPanComplete: ({ chart }) => settle(chart)
		},
		zoom: {
			wheel: { enabled: true },
			pinch: { enabled: true },
			mode: 'x',
			onZoomStart: shouldStartWheelZoom,
			onZoom: ({ chart }) => void track(chart),
			onZoomComplete: ({ chart }) => settle(chart)
		}
	};

	return {
		options,
		zoomIn: (chart) => callZoom(chart, 1.25),
		zoomOut: (chart) => callZoom(chart, 0.8),
		resetZoom(chart) {
			const reset = (chart as (ZoomableChart & ZoomMethods) | null | undefined)?.resetZoom;
			if (!chart || typeof reset !== 'function') return;
			reset.call(chart);
			settle(chart);
		},
		destroy() {
			if (releaseTimeout) clearTimeout(releaseTimeout);
			releaseTimeout = undefined;
		}
	};
}
