import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import AverageChart from '../charts/averageChart.svelte';
import { resetChartDataRequests } from '$lib/raid/chartDataCache';
import { lastChart, resetLastChart } from './stubs/chartStubState';

vi.mock('svelte-chartjs', async () => ({
	Chart: (await import('./stubs/chartStub.svelte')).default
}));

// The zoom plugin needs a real canvas; the chart works without it.
vi.mock('chartjs-plugin-zoom', () => ({ default: { id: 'zoom' } }));

function okJson(body: unknown): Promise<Response> {
	return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) } as Response);
}

const averages = [
	{ time_seconds: 0, avg: 100, std: 10, n: 8, ci: 5, encounter_id: 1 },
	{ time_seconds: 1, avg: 120, std: 10, n: 8, ci: 5, encounter_id: 1 }
];

describe('AverageChart', () => {
	beforeEach(() => {
		vi.mocked(fetch).mockReset();
		localStorage.clear();
		resetChartDataRequests();
		resetLastChart();
		vi.spyOn(console, 'error').mockImplementation(() => {});
	});

	it('shows the loading state in the chart box from the first render', () => {
		vi.mocked(fetch).mockReturnValue(new Promise(() => {}));
		render(AverageChart, { props: { encounterId: 1, encounterName: 'Heroic Testboss' } });
		expect(screen.getByRole('status')).toHaveTextContent('Loading damage data');
	});

	it('shows a plain error without server text', async () => {
		vi.mocked(fetch).mockImplementation((input) =>
			String(input).includes('damage-average')
				? Promise.resolve({
						ok: false,
						status: 500,
						json: () => Promise.resolve({ error: 'password authentication failed' })
					} as Response)
				: okJson([])
		);

		render(AverageChart, { props: { encounterId: 1 } });

		const alert = await screen.findByRole('alert');
		expect(alert).toHaveTextContent('Damage data could not be loaded. Try again later.');
		expect(alert).not.toHaveTextContent('password');
	});

	it('clears an earlier error when the boss changes', async () => {
		vi.mocked(fetch).mockImplementation((input) => {
			const url = String(input);
			if (url.includes('damage-average') && url.includes('bossId=1&')) {
				return Promise.resolve({ ok: false, status: 500 } as Response);
			}
			if (url.includes('damage-average')) return okJson(averages);
			return okJson([]);
		});

		const view = render(AverageChart, { props: { encounterId: 1 } });
		await screen.findByRole('alert');

		await view.rerender({ encounterId: 2 });
		expect(await screen.findByRole('img')).toBeInTheDocument();
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('shows 100% again after moving to another boss while zoomed in', async () => {
		vi.mocked(fetch).mockImplementation((input) =>
			String(input).includes('damage-average') ? okJson(averages) : okJson([])
		);
		const view = render(AverageChart, { props: { encounterId: 1 } });
		await screen.findByRole('img');
		const zoomed = { data: { labels: Array.from({ length: 10 }, (_, i) => i) } };
		await vi.waitFor(() => {
			const options = lastChart.options as {
				plugins?: { zoom?: { zoom?: { onZoomComplete?: (ctx: unknown) => void } } };
			};
			const onZoomComplete = options.plugins?.zoom?.zoom?.onZoomComplete;
			expect(onZoomComplete).toBeTypeOf('function');
			// A quarter of the nine-second range in view: 225%.
			onZoomComplete?.({ chart: { ...zoomed, scales: { x: { min: 0, max: 4 } } } });
		});
		const label = () => document.querySelector('.zoom-label')?.textContent;
		const announced = () => document.querySelector('.zoom-controls [aria-live]')?.textContent;
		await vi.waitFor(() => expect(label()).toBe('Zoom 225%'));
		expect(announced()).toBe('Zoom 225%');

		await view.rerender({ encounterId: 2 });
		await screen.findByRole('img');
		expect(label()).toBe('Zoom 100%');
		expect(announced()).toBe('');
	});

	it('drops a late answer for a boss the visitor has left', async () => {
		let resolveFirst!: (response: Response) => void;
		vi.mocked(fetch).mockImplementation((input) => {
			const url = String(input);
			if (url.includes('damage-average') && url.includes('bossId=1&')) {
				return new Promise<Response>((resolve) => (resolveFirst = resolve));
			}
			if (url.includes('damage-average')) return okJson([]);
			return okJson([]);
		});

		const view = render(AverageChart, { props: { encounterId: 1 } });
		await view.rerender({ encounterId: 2 });
		await screen.findByText('No kills logged for this difficulty yet.');

		resolveFirst({ ok: true, status: 200, json: () => Promise.resolve(averages) } as Response);
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(screen.getByText('No kills logged for this difficulty yet.')).toBeInTheDocument();
		expect(screen.queryByRole('img')).toBeNull();
	});

	it('says so when a boss has no logged kills', async () => {
		vi.mocked(fetch).mockImplementation(() => okJson([]));
		render(AverageChart, { props: { encounterId: 3 } });
		const message = await screen.findByText('No kills logged for this difficulty yet.');
		expect(message).toHaveAttribute('role', 'status');
	});

	it('labels the chart for screen readers and paints its own background', async () => {
		vi.mocked(fetch).mockImplementation((input) =>
			String(input).includes('damage-average') ? okJson(averages) : okJson([])
		);
		render(AverageChart, { props: { encounterId: 4, encounterName: 'Heroic Testboss' } });
		const chart = await screen.findByRole('img');
		expect(chart).toHaveAttribute(
			'aria-label',
			'Average damage taken per second and deaths per kill for Heroic Testboss'
		);
		// The dark card is passed to this chart only, not registered globally.
		expect(chart).toHaveAttribute('data-plugins', 'customBackgroundColor');
		expect(chart).toHaveAttribute('data-label-count', '2');
	});

	it('reads times from the labels and prints a real 0 in the tooltip', async () => {
		// Starts at 0:30 and skips a second, so the point index is not the time.
		// A spread wider than the average puts the lower band at exactly 0.
		const lateStart = [
			{ time_seconds: 30, avg: 100, std: 150, n: 8, ci: 5, encounter_id: 1 },
			{ time_seconds: 32, avg: 100, std: 150, n: 8, ci: 5, encounter_id: 1 }
		];
		vi.mocked(fetch).mockImplementation((input) =>
			String(input).includes('damage-average') ? okJson(lateStart) : okJson([])
		);
		render(AverageChart, { props: { encounterId: 5 } });
		await screen.findByRole('img');

		type Dataset = { label?: string; data: number[] };
		const data = lastChart.data as { labels: string[]; datasets: Dataset[] };
		const options = lastChart.options as {
			scales: {
				x: {
					ticks: {
						callback: (this: { getLabelForValue(i: number): string }, value: number) => string;
					};
				};
				y: { title: { text: string } };
			};
			plugins: {
				tooltip: {
					callbacks: {
						title(context: { label: string }[]): string;
						label(context: unknown): string;
					};
				};
			};
		};

		const axis = { getLabelForValue: (index: number) => data.labels[index] };
		expect(options.scales.x.ticks.callback.call(axis, 0)).toBe('0:30');
		expect(options.scales.x.ticks.callback.call(axis, 1)).toBe('0:32');
		expect(options.plugins.tooltip.callbacks.title([{ label: '32' }])).toBe('0:32');

		const upper = data.datasets[1].data[0];
		expect(data.datasets[2].data[0]).toBe(0);
		const label = options.plugins.tooltip.callbacks.label({
			parsed: { y: upper },
			chart: { data },
			dataset: data.datasets[1],
			datasetIndex: 1,
			dataIndex: 0
		});
		expect(label).toBe(`Standard deviation range: 0 - ${Math.round(upper).toLocaleString()}`);
		// Labels are in sentence case, as everywhere else on the site.
		expect(data.datasets.map((d) => d.label)).toEqual(
			expect.arrayContaining(['Average damage', 'Standard deviation', 'Confidence interval'])
		);
		expect(options.scales.y.title.text).toBe('Damage taken');
	});

	it('turns off the draw-in animation when reduced motion is set', async () => {
		const spy = vi.spyOn(window, 'matchMedia').mockImplementation(
			(query: string) =>
				({
					matches: query === '(prefers-reduced-motion: reduce)',
					media: query
				}) as MediaQueryList
		);
		try {
			vi.mocked(fetch).mockImplementation((input) =>
				String(input).includes('damage-average') ? okJson(averages) : okJson([])
			);
			render(AverageChart, { props: { encounterId: 1 } });
			await screen.findByRole('img');
			expect((lastChart.options as { animation?: unknown }).animation).toBe(false);
		} finally {
			spy.mockRestore();
		}
	});
});
