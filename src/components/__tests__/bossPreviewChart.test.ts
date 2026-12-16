import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/svelte';
import BossPreviewChart from '../charts/bossPreviewChart.svelte';
import { damageAverageCacheKey, resetChartDataRequests } from '$lib/raid/chartDataCache';

vi.mock('svelte-chartjs', async () => ({
	Chart: (await import('./stubs/previewChartStub.svelte')).default
}));

interface Drawn {
	labels: string[];
	datasets: { label: string; data: (number | null)[]; borderWidth: number }[];
}

const point = (time_seconds: number, avg: number) => ({
	time_seconds,
	avg,
	std: 1,
	n: 5,
	ci: 1,
	encounter_id: 3470
});

function jsonResponse(body: unknown, status = 200): Promise<Response> {
	return Promise.resolve({
		ok: status >= 200 && status < 300,
		status,
		json: () => Promise.resolve(body)
	} as Response);
}

/** Answers Heroic (difficulty 4) and Mythic (difficulty 5) with what each test gives. */
function serve(
	heroic: { body: unknown; status?: number },
	mythic: { body: unknown; status?: number }
) {
	vi.mocked(fetch).mockImplementation((input) => {
		const url = String(input);
		if (url.includes('difficulty=4')) return jsonResponse(heroic.body, heroic.status);
		if (url.includes('difficulty=5')) return jsonResponse(mythic.body, mythic.status);
		return jsonResponse([]);
	});
}

async function drawn(): Promise<Drawn> {
	const chart = await screen.findByTestId('chart');
	return JSON.parse(chart.getAttribute('data-chart') ?? 'null') as Drawn;
}

const spinner = (container: HTMLElement) => container.querySelector('.animate-spin');

describe('BossPreviewChart', () => {
	beforeEach(() => {
		vi.mocked(fetch).mockReset();
		localStorage.clear();
		resetChartDataRequests();
	});

	it('requests both Heroic and Mythic damage series', async () => {
		serve({ body: [point(0, 100)] }, { body: [point(0, 200)] });
		render(BossPreviewChart, { props: { bossId: 3470, difficulty: 'heroic' } });

		await waitFor(() => {
			const urls = vi.mocked(fetch).mock.calls.map(([input]) => String(input));
			expect(urls).toContain('/api/damage-average?bossId=3470&difficulty=4');
			expect(urls).toContain('/api/damage-average?bossId=3470&difficulty=5');
		});
	});

	it('draws both difficulties, with the chosen one emphasised, and stops the spinner', async () => {
		serve({ body: [point(0, 100), point(1, 110)] }, { body: [point(0, 200), point(1, 220)] });
		const { container } = render(BossPreviewChart, {
			props: { bossId: 3471, difficulty: 'mythic' }
		});

		const chart = await drawn();
		const byLabel = Object.fromEntries(chart.datasets.map((d) => [d.label, d]));
		expect(Object.keys(byLabel).sort()).toEqual(['Heroic', 'Mythic']);
		expect(byLabel.Heroic.data).toEqual([100, 110]);
		expect(byLabel.Mythic.data).toEqual([200, 220]);
		expect(byLabel.Mythic.borderWidth).toBe(2);
		expect(byLabel.Heroic.borderWidth).toBeLessThan(2);
		expect(spinner(container)).toBeNull();
	});

	it('still draws one difficulty when the other fails', async () => {
		serve({ body: { error: 'down' }, status: 500 }, { body: [point(0, 200), point(1, 220)] });
		const { container } = render(BossPreviewChart, { props: { bossId: 3472 } });

		const chart = await drawn();
		const mythic = chart.datasets.find((d) => d.label === 'Mythic');
		expect(mythic?.data).toEqual([200, 220]);
		expect(spinner(container)).toBeNull();
	});

	it('says there is no data, and stops the spinner, when both are empty', async () => {
		serve({ body: [] }, { body: [] });
		const { container } = render(BossPreviewChart, { props: { bossId: 3473 } });

		expect(await screen.findByText('No data yet')).toBeInTheDocument();
		expect(screen.queryByTestId('chart')).toBeNull();
		expect(spinner(container)).toBeNull();
	});

	it('draws from the stored copy without asking the server', async () => {
		const now = Date.now();
		for (const [id, avg] of [
			[4, 100],
			[5, 200]
		]) {
			localStorage.setItem(
				damageAverageCacheKey(3474, id),
				JSON.stringify({ ts: now, ttl: 60_000, value: [point(0, avg)] })
			);
		}
		render(BossPreviewChart, { props: { bossId: 3474 } });

		const chart = await drawn();
		expect(chart.datasets.map((d) => d.data)).toEqual([[100], [200]]);
		expect(fetch).not.toHaveBeenCalled();
	});
});
