import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import BossPreviewChart from '../charts/bossPreviewChart.svelte';
import { damageAverageCacheKey, resetChartDataRequests } from '$lib/raid/chartDataCache';

vi.mock('svelte-chartjs', async () => ({
	Chart: (await import('./stubs/chartStub.svelte')).default
}));

function okJson(body: unknown): Response {
	return { ok: true, status: 200, json: () => Promise.resolve(body) } as Response;
}

describe('BossPreviewChart cache and accessibility', () => {
	beforeEach(() => {
		vi.mocked(fetch).mockReset();
		localStorage.clear();
		resetChartDataRequests();
	});

	it('does not store an empty series that would hide the boss chart later', async () => {
		vi.mocked(fetch).mockResolvedValue(okJson([]));
		render(BossPreviewChart, { props: { bossId: 77 } });

		expect(await screen.findByText('No data yet')).toBeInTheDocument();
		expect(localStorage.getItem(damageAverageCacheKey(77, 4))).toBeNull();
		expect(localStorage.getItem(damageAverageCacheKey(77, 5))).toBeNull();
	});

	it('is hidden from screen readers and paints no dark card', async () => {
		vi.mocked(fetch).mockResolvedValue(
			okJson([{ time_seconds: 0, avg: 100, std: 1, n: 5, ci: 1, encounter_id: 78 }])
		);
		const { container } = render(BossPreviewChart, { props: { bossId: 78 } });

		const chart = await screen.findByTestId('chart');
		expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true');
		expect(chart).toHaveAttribute('data-plugins', '');
		expect(container.textContent).not.toMatch(/average damage taken/i);
	});
});
