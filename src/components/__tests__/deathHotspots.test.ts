import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import DeathHotspots from '../charts/deathHotspots.svelte';
import { resetChartDataRequests } from '$lib/raid/chartDataCache';

function okJson(body: unknown): Response {
	return { ok: true, status: 200, json: () => Promise.resolve(body) } as Response;
}

const rows = [
	{ time_seconds: 30, death_count: 4, sample_count: 20 },
	{ time_seconds: 31, death_count: 2, sample_count: 20 }
];

describe('DeathHotspots', () => {
	beforeEach(() => {
		vi.mocked(fetch).mockReset();
		localStorage.clear();
		resetChartDataRequests();
		vi.spyOn(console, 'warn').mockImplementation(() => {});
	});

	it('names the sample unit the same way everywhere', async () => {
		vi.mocked(fetch).mockResolvedValue(okJson(rows));
		render(DeathHotspots, { props: { bossId: 1 } });

		expect(await screen.findByText('deaths · 20 kills')).toBeInTheDocument();
		expect(screen.getByText('6', { selector: '.meta-num' })).toBeInTheDocument();
		expect(screen.getByText('0.30/kill')).toBeInTheDocument();
		expect(screen.getByText(/across logged kills/)).toBeInTheDocument();
		expect(screen.queryByText(/fights|\/pull|in this fight/)).toBeNull();
	});

	it('uses the singular for one kill', async () => {
		vi.mocked(fetch).mockResolvedValue(
			okJson([{ time_seconds: 3, death_count: 1, sample_count: 1 }])
		);
		render(DeathHotspots, { props: { bossId: 2 } });
		expect(await screen.findByText('death · 1 kill')).toBeInTheDocument();
	});

	it('keeps a late failure for the previous boss off the current one', async () => {
		let failFirst!: () => void;
		vi.mocked(fetch).mockImplementation((input) => {
			if (String(input).includes('bossId=10&')) {
				return new Promise<Response>((resolve) => {
					failFirst = () => resolve({ ok: false, status: 500 } as Response);
				});
			}
			return Promise.resolve(okJson(rows));
		});

		const view = render(DeathHotspots, { props: { bossId: 10 } });
		await view.rerender({ bossId: 11 });
		expect(await screen.findByText('0:30-0:34')).toBeInTheDocument();

		failFirst();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(screen.queryByText('Failed to load death hotspots.')).toBeNull();
		expect(screen.getByText('0:30-0:34')).toBeInTheDocument();
	});

	it('shows an error for the current boss', async () => {
		vi.mocked(fetch).mockResolvedValue({ ok: false, status: 500 } as Response);
		render(DeathHotspots, { props: { bossId: 12 } });
		expect(await screen.findByText('Failed to load death hotspots.')).toBeInTheDocument();
	});
});
