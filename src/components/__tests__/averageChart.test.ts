import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import AverageChart from '../charts/averageChart.svelte';
import { resetChartDataRequests } from '$lib/raid/chartDataCache';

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
});
