/**
 * Turns per-second death counts for a boss into the ranked five-second
 * windows shown under the boss chart.
 */
import type { DeathHotspotRow } from './chartDataCache';

export interface HotspotWindow {
	start_seconds: number;
	end_seconds: number;
	death_count: number;
	sample_count: number;
}

export const HOTSPOT_WINDOW_SECONDS = 5;
export const MAX_HOTSPOT_WINDOWS = 8;

/**
 * Slides a five-second window over every second that has deaths, then keeps
 * the windows with the most deaths that do not overlap one already picked.
 * Ties go to the earlier window. A window's sample count is the largest count
 * of the seconds inside it; when none of them has one, the largest count in
 * the whole fight stands in, so the per-kill rate is never divided by zero.
 */
export function buildHotspotWindows(
	sourceRows: readonly DeathHotspotRow[],
	windowSeconds = HOTSPOT_WINDOW_SECONDS,
	maxWindows = MAX_HOTSPOT_WINDOWS
): HotspotWindow[] {
	const positiveRows = sourceRows.filter((row) => row.death_count > 0);
	if (positiveRows.length === 0) return [];

	const rowsBySecond = new Map(sourceRows.map((row) => [row.time_seconds, row]));
	const firstSecond = Math.min(...positiveRows.map((row) => row.time_seconds));
	const lastSecond = Math.max(...positiveRows.map((row) => row.time_seconds));
	const fallbackSampleCount = sourceRows.reduce((max, row) => Math.max(max, row.sample_count), 0);
	const windows: HotspotWindow[] = [];

	for (let startSecond = firstSecond; startSecond <= lastSecond; startSecond += 1) {
		let deathCount = 0;
		let sampleCount = 0;

		for (let offset = 0; offset < windowSeconds; offset += 1) {
			const row = rowsBySecond.get(startSecond + offset);
			if (!row) continue;
			deathCount += row.death_count;
			sampleCount = Math.max(sampleCount, row.sample_count);
		}

		if (deathCount > 0) {
			windows.push({
				start_seconds: startSecond,
				end_seconds: startSecond + windowSeconds - 1,
				death_count: deathCount,
				sample_count: sampleCount || fallbackSampleCount
			});
		}
	}

	windows.sort((a, b) => b.death_count - a.death_count || a.start_seconds - b.start_seconds);

	const selected: HotspotWindow[] = [];
	for (const hotspotWindow of windows) {
		const overlapsSelectedWindow = selected.some(
			(selectedWindow) =>
				hotspotWindow.start_seconds <= selectedWindow.end_seconds &&
				selectedWindow.start_seconds <= hotspotWindow.end_seconds
		);
		if (overlapsSelectedWindow) continue;

		selected.push(hotspotWindow);
		if (selected.length >= maxWindows) break;
	}

	return selected;
}

/**
 * Deaths per logged kill for each second. A row without a sample count is
 * read as one kill, so a rate is never divided by zero.
 */
export function deathRateBySecond(rows: readonly DeathHotspotRow[]): Map<number, number> {
	return new Map(rows.map((row) => [row.time_seconds, row.death_count / (row.sample_count || 1)]));
}
