/**
 * What the chart stub was last rendered with, so tests can reach the chart's
 * callbacks (legend clicks, tooltips, ticks) without a canvas. Only one chart
 * is rendered per test, so one slot is enough.
 */
export const lastChart: { data?: unknown; options?: unknown } = {};

export function resetLastChart(): void {
	lastChart.data = undefined;
	lastChart.options = undefined;
}
