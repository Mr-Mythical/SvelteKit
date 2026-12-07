import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import TitleCutoffChart from '../week/titleCutoffChart.svelte';

const DAY = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 9, 1);
const history = Array.from({ length: 15 }, (_, i) => ({
	at: START + i * DAY,
	score: 4000 + i * 2,
	players: 700 + i
}));
const projection = { at: new Date(START + 42 * DAY).toISOString(), score: 4060 };

describe('TitleCutoffChart', () => {
	it('describes the line and the projection for screen readers', () => {
		render(TitleCutoffChart, { history, projection, label: 'Title cutoff in the EU' });
		const slider = screen.getByRole('slider', { name: 'Title cutoff in the EU' });
		expect(slider.getAttribute('aria-valuetext')).toBe('Thu, Nov 12: 4,060, projected');
		const summary = document.getElementById(slider.getAttribute('aria-describedby')!);
		expect(summary?.textContent).toBe(
			'Title cutoff in the EU: 4,000 on Oct 1, 4,028 on Oct 15, projected 4,060 by Nov 12'
		);
	});

	it('steps through the days with the arrow keys', async () => {
		render(TitleCutoffChart, { history, projection, label: 'Title cutoff' });
		const slider = screen.getByRole('slider');
		await fireEvent.focus(slider);
		await fireEvent.keyDown(slider, { key: 'ArrowLeft' });
		expect(slider.getAttribute('aria-valuetext')).toBe('Thu, Oct 15: 4,028, 714 players');
		await fireEvent.keyDown(slider, { key: 'Home' });
		expect(slider.getAttribute('aria-valuenow')).toBe('0');
		expect(slider.getAttribute('aria-valuetext')).toBe('Thu, Oct 1: 4,000, 700 players');
	});

	it('lists the numbers week by week, newest first, after the projection', () => {
		const { container } = render(TitleCutoffChart, { history, projection, label: 'Title cutoff' });
		const rows = [...container.querySelectorAll('.table-view tbody tr')].map((row) =>
			[...row.querySelectorAll('td')].map((cell) => cell.textContent)
		);
		expect(rows).toEqual([
			['Thu, Nov 12 (projected)', '4,060', ''],
			['Thu, Oct 15', '4,028', '714'],
			['Thu, Oct 8', '4,014', '707'],
			['Thu, Oct 1', '4,000', '700']
		]);
	});
});
