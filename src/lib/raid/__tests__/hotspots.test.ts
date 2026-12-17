import { describe, expect, it } from 'vitest';
import { buildHotspotWindows, deathRateBySecond } from '../hotspots';

function row(time_seconds: number, death_count: number, sample_count = 10) {
	return { time_seconds, death_count, sample_count };
}

describe('buildHotspotWindows', () => {
	it('returns nothing for no rows or rows without deaths', () => {
		expect(buildHotspotWindows([])).toEqual([]);
		expect(buildHotspotWindows([row(1, 0), row(2, 0)])).toEqual([]);
	});

	it('sums deaths over five seconds and skips seconds with no row', () => {
		const windows = buildHotspotWindows([row(10, 2), row(12, 3), row(30, 1)]);
		// Windows start between the first and last death, so the one holding
		// both early deaths starts at 10.
		expect(windows[0]).toEqual({
			start_seconds: 10,
			end_seconds: 14,
			death_count: 5,
			sample_count: 10
		});
	});

	it('does not return overlapping windows', () => {
		const windows = buildHotspotWindows([row(10, 5), row(11, 5), row(13, 1), row(20, 2)]);
		for (const a of windows) {
			for (const b of windows) {
				if (a === b) continue;
				expect(a.start_seconds > b.end_seconds || b.start_seconds > a.end_seconds).toBe(true);
			}
		}
		expect(windows[0].death_count).toBe(11);
	});

	it('breaks ties by the earlier window', () => {
		const windows = buildHotspotWindows([row(10, 1), row(40, 1)]);
		expect(windows.map((w) => w.start_seconds)).toEqual([10, 36]);
	});

	it('keeps at most eight windows', () => {
		const rows = Array.from({ length: 20 }, (_, i) => row(i * 10, 20 - i));
		const windows = buildHotspotWindows(rows);
		expect(windows).toHaveLength(8);
		expect(windows[0].death_count).toBe(20);
	});

	it('falls back to the largest sample count when a window has none', () => {
		const windows = buildHotspotWindows([row(5, 0, 12), row(20, 2, 0)]);
		expect(windows[0].sample_count).toBe(12);
	});
});

describe('deathRateBySecond', () => {
	it('divides deaths by kills and treats a missing sample count as one kill', () => {
		const rates = deathRateBySecond([
			{ time_seconds: 10, death_count: 3, sample_count: 6 },
			{ time_seconds: 11, death_count: 2, sample_count: 0 }
		]);
		expect(rates.get(10)).toBe(0.5);
		expect(rates.get(11)).toBe(2);
		expect(rates.has(12)).toBe(false);
	});
});
