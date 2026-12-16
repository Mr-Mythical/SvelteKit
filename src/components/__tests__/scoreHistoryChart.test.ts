import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import ScoreHistoryChart from '../character/scoreHistoryChart.svelte';

const dots = () =>
	[...document.querySelectorAll('circle.dot')].map((c) => Number(c.getAttribute('cx')));
const svgLabel = () => document.querySelector('svg')?.getAttribute('aria-label');

describe('ScoreHistoryChart', () => {
	afterEach(() => cleanup());

	it('places weeks by date, so a gap of weeks shows as a gap', () => {
		render(ScoreHistoryChart, {
			weeks: [
				{ weekStart: '2026-11-03T00:00:00.000Z', score: 2000 },
				{ weekStart: '2026-11-10T00:00:00.000Z', score: 2100 },
				// Four weeks with no runs.
				{ weekStart: '2026-12-15T00:00:00.000Z', score: 2400 }
			]
		});
		const [a, b, c] = dots();
		// Plot area runs from 48 to 624: one week of six is a sixth of it.
		expect(a).toBeCloseTo(48);
		expect(b).toBeCloseTo(48 + 576 / 6);
		expect(c).toBeCloseTo(624);
	});

	it('spaces the points evenly when a date does not parse', () => {
		render(ScoreHistoryChart, {
			weeks: [
				{ weekStart: 'not a date', score: 2000 },
				{ weekStart: '2026-11-10T00:00:00.000Z', score: 2100 },
				{ weekStart: '2026-12-15T00:00:00.000Z', score: 2400 }
			]
		});
		expect(dots()).toEqual([48, 336, 624]);
	});

	it('writes dates in British order in UTC, whatever the locale', () => {
		render(ScoreHistoryChart, {
			weeks: [
				{ weekStart: '2026-12-01T23:30:00.000Z', score: 2000 },
				{ weekStart: '2026-12-08T23:30:00.000Z', score: 2101 }
			]
		});
		expect(svgLabel()).toBe('Score by week: 1 Dec 2000, 8 Dec 2101');
		const axis = [...document.querySelectorAll('text.axis')].map((t) => t.textContent);
		expect(axis).toContain('1 Dec');
		expect(axis).toContain('8 Dec');
	});

	it('draws a single week at the left edge', () => {
		render(ScoreHistoryChart, { weeks: [{ weekStart: '2026-12-01T00:00:00.000Z', score: 1500 }] });
		expect(dots()).toEqual([48]);
	});
});
