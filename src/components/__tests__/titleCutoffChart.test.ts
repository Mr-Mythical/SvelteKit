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
		expect(slider.getAttribute('aria-valuetext')).toBe('Thu 12 Nov: 4,060, projected');
		const summary = document.getElementById(slider.getAttribute('aria-describedby')!);
		expect(summary?.textContent).toBe(
			'Title cutoff in the EU: 4,000 on 1 Oct, 4,028 on 15 Oct, projected 4,060 by 12 Nov'
		);
	});

	it('steps through the days with the arrow keys', async () => {
		render(TitleCutoffChart, { history, projection, label: 'Title cutoff' });
		const slider = screen.getByRole('slider');
		await fireEvent.focus(slider);
		await fireEvent.keyDown(slider, { key: 'ArrowLeft' });
		expect(slider.getAttribute('aria-valuetext')).toBe('Thu 15 Oct: 4,028, 714 players');
		await fireEvent.keyDown(slider, { key: 'Home' });
		expect(slider.getAttribute('aria-valuenow')).toBe('0');
		expect(slider.getAttribute('aria-valuetext')).toBe('Thu 1 Oct: 4,000, 700 players');
	});

	it('lists the projection first, then the numbers week by week, newest first', () => {
		const { container } = render(TitleCutoffChart, { history, projection, label: 'Title cutoff' });
		const rows = [...container.querySelectorAll('.table-view tbody tr')].map((row) =>
			[...row.querySelectorAll('td')].map((cell) => cell.textContent)
		);
		expect(rows).toEqual([
			['Thu 12 Nov (projected)', '4,060', ''],
			['Thu 15 Oct', '4,028', '714'],
			['Thu 8 Oct', '4,014', '707'],
			['Thu 1 Oct', '4,000', '700']
		]);
	});

	it('renders a short note instead of looping forever when there are no numbers', () => {
		const { container } = render(TitleCutoffChart, {
			history: [],
			projection: null,
			label: 'Title cutoff in the US'
		});
		expect(screen.queryByRole('slider')).toBeNull();
		expect(container.textContent).toContain('Title cutoff in the US: no numbers yet.');
	});

	it('reads the day a finger taps and keeps it after the finger lifts', async () => {
		render(TitleCutoffChart, { history, projection: null, label: 'Title cutoff' });
		const slider = screen.getByRole('slider');
		slider.getBoundingClientRect = () =>
			({ left: 0, top: 0, width: 720, height: 240, right: 720, bottom: 240 }) as DOMRect;
		// Just inside the plot's left edge, which is the first day.
		await fireEvent.pointerDown(slider, { clientX: 50, pointerType: 'touch' });
		await fireEvent.pointerLeave(slider, { pointerType: 'touch' });
		await fireEvent.focus(slider);
		expect(slider.getAttribute('aria-valuenow')).toBe('0');
		expect(slider.getAttribute('aria-valuetext')).toBe('Thu 1 Oct: 4,000, 700 players');
	});

	it('clears the reading when a mouse leaves', async () => {
		render(TitleCutoffChart, { history, projection: null, label: 'Title cutoff' });
		const slider = screen.getByRole('slider');
		slider.getBoundingClientRect = () =>
			({ left: 0, top: 0, width: 720, height: 240, right: 720, bottom: 240 }) as DOMRect;
		await fireEvent.pointerMove(slider, { clientX: 50, pointerType: 'mouse' });
		expect(slider.getAttribute('aria-valuenow')).toBe('0');
		await fireEvent.pointerLeave(slider, { pointerType: 'mouse' });
		expect(slider.getAttribute('aria-valuenow')).toBe(String(history.length - 1));
	});
});
