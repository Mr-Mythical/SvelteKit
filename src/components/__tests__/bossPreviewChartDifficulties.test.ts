import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/svelte';
import BossPreviewChart from '../charts/bossPreviewChart.svelte';
import { resetChartDataRequests } from '$lib/raid/chartDataCache';
import { lastChart, resetLastChart } from './stubs/chartStubState';

vi.mock('svelte-chartjs', async () => ({
	Chart: (await import('./stubs/chartStub.svelte')).default
}));

// A Season 1 boss: one Mythic guide, and Mythic logs only.
const MYTHIC_ONLY_BOSS = 3176;
// A Season 2 boss with Heroic and Mythic guides.
const SPLIT_BOSS = 3470;

const point = (time_seconds: number, avg: number) => ({
	time_seconds,
	avg,
	std: 1,
	n: 5,
	ci: 1,
	encounter_id: 1
});

function requestedUrls(): string[] {
	return vi.mocked(fetch).mock.calls.map(([input]) => String(input));
}

describe('BossPreviewChart difficulties', () => {
	beforeEach(() => {
		vi.mocked(fetch).mockReset();
		vi.mocked(fetch).mockImplementation(() =>
			Promise.resolve({
				ok: true,
				status: 200,
				json: () => Promise.resolve([point(0, 100), point(1, 120)])
			} as Response)
		);
		localStorage.clear();
		resetChartDataRequests();
		resetLastChart();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('asks only for Mythic for a boss that has no Heroic data', async () => {
		render(BossPreviewChart, { props: { bossId: MYTHIC_ONLY_BOSS, difficulty: 'mythic' } });

		const chart = await screen.findByTestId('chart');
		expect(chart).toHaveAttribute('data-datasets', 'Mythic');
		expect(requestedUrls()).toEqual([
			`/api/damage-average?bossId=${MYTHIC_ONLY_BOSS}&difficulty=5`
		]);
	});

	it('still asks for both difficulties for a boss with Heroic and Mythic guides', async () => {
		render(BossPreviewChart, { props: { bossId: SPLIT_BOSS, difficulty: 'heroic' } });

		await screen.findByTestId('chart');
		expect(requestedUrls().sort()).toEqual([
			`/api/damage-average?bossId=${SPLIT_BOSS}&difficulty=4`,
			`/api/damage-average?bossId=${SPLIT_BOSS}&difficulty=5`
		]);
	});

	it('loads exactly the difficulties a caller passes', async () => {
		render(BossPreviewChart, {
			props: { bossId: SPLIT_BOSS, difficulty: 'heroic', difficulties: ['heroic'] }
		});

		const chart = await screen.findByTestId('chart');
		expect(chart).toHaveAttribute('data-datasets', 'Heroic');
		await waitFor(() =>
			expect(requestedUrls()).toEqual([`/api/damage-average?bossId=${SPLIT_BOSS}&difficulty=4`])
		);
	});

	it('turns off the draw-in animation when reduced motion is set', async () => {
		vi.spyOn(window, 'matchMedia').mockImplementation(
			(query: string) =>
				({ matches: query === '(prefers-reduced-motion: reduce)', media: query }) as MediaQueryList
		);
		render(BossPreviewChart, { props: { bossId: SPLIT_BOSS } });

		await screen.findByTestId('chart');
		expect((lastChart.options as { animation?: unknown }).animation).toBe(false);
	});
});
