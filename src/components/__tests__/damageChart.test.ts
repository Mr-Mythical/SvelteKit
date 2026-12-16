import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import { registry } from 'chart.js';
import DamageChart from '../charts/damageChart.svelte';
import { resetChartDataRequests } from '$lib/raid/chartDataCache';
import type { CastEvent, Player, Series } from '$lib/types/apiTypes';

vi.mock('svelte-chartjs', async () => ({
	Chart: (await import('./stubs/chartStub.svelte')).default
}));

// The real module loads SvelteKit's client runtime, which replaces the
// mocked global fetch.
vi.mock('$app/paths', () => ({ base: '', assets: '' }));

// The zoom plugin never finishes loading here, so the test sees the controls
// as they are before it is ready.
vi.mock('$lib/ui/chartZoom', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/ui/chartZoom')>()),
	loadZoomPlugin: () => new Promise<boolean>(() => {})
}));

function series(overrides: Partial<Series>): Series {
	return {
		name: 'Series',
		id: 1,
		type: 'line',
		pointStart: 1_000_000,
		pointInterval: 1000,
		data: [1, 2, 3],
		...overrides
	};
}

const healer: Player = {
	name: 'Brightmend',
	id: 7,
	guid: 100,
	type: 'Priest',
	server: 'Testrealm',
	icon: '',
	specs: [],
	minItemLevel: 0,
	maxItemLevel: 0,
	potionUse: 0,
	healthstoneUse: 0,
	combatantInfo: []
};

const bossCast: CastEvent = {
	timestamp: 1_001_000,
	type: 'cast',
	sourceID: 1,
	targetID: 2,
	abilityGameID: 424242,
	abilityName: 'Crushing Testwave',
	fight: 1
};

// An encounter the site has no notes for.
const UNKNOWN_ENCOUNTER = 999_001;

describe('DamageChart', () => {
	beforeEach(() => {
		vi.mocked(fetch).mockReset();
		vi.mocked(fetch).mockResolvedValue({
			ok: true,
			status: 200,
			json: () => Promise.resolve([])
		} as Response);
		localStorage.clear();
		resetChartDataRequests();
	});

	it('draws a pull that has healing but no damage series', async () => {
		render(DamageChart, {
			props: {
				encounterId: UNKNOWN_ENCOUNTER,
				damageEvents: [],
				healingEvents: [series({ name: 'Total', data: [5, 6, 7, 8] })]
			}
		});

		const chart = await screen.findByRole('img');
		expect(chart).toHaveAttribute('data-label-count', '4');
	});

	it('gives each healer a legend line named after them', async () => {
		render(DamageChart, {
			props: {
				encounterId: UNKNOWN_ENCOUNTER,
				damageEvents: [series({})],
				healingEvents: [series({ name: 'Brightmend', guid: 100 })],
				allHealers: [healer]
			}
		});

		const chart = await screen.findByRole('img');
		expect(chart.getAttribute('data-datasets')?.split('|')).toContain('Brightmend');
	});

	it('applies default ability filters and a heading for a boss without notes', async () => {
		render(DamageChart, {
			props: {
				encounterId: UNKNOWN_ENCOUNTER,
				damageEvents: [series({})],
				bossEvents: [bossCast]
			}
		});

		expect(await screen.findByRole('heading', { name: 'Boss abilities' })).toBeInTheDocument();
		const checkbox = screen.getByRole('checkbox', {
			name: 'Show Crushing Testwave on the chart'
		});
		expect(checkbox).toHaveAttribute('aria-checked', 'true');
	});

	it('labels the canvas and keeps the dark card to this chart', async () => {
		render(DamageChart, {
			props: { encounterId: UNKNOWN_ENCOUNTER, damageEvents: [series({})] }
		});

		const chart = await screen.findByRole('img');
		expect(chart).toHaveAttribute(
			'aria-label',
			'Damage taken and healing done over time in this pull'
		);
		expect(chart).toHaveAttribute('data-plugins', 'customBackgroundColor');
		expect(() => registry.getPlugin('customBackgroundColor')).toThrow();
	});

	it('keeps the zoom buttons disabled until the zoom plugin has loaded', async () => {
		render(DamageChart, {
			props: { encounterId: UNKNOWN_ENCOUNTER, damageEvents: [series({})] }
		});

		expect(await screen.findByRole('button', { name: 'Zoom in' })).toBeDisabled();
		expect(screen.getByRole('button', { name: 'Reset zoom' })).toBeDisabled();
	});

	it('no longer renders its own deaths table', () => {
		render(DamageChart, {
			props: { encounterId: UNKNOWN_ENCOUNTER, damageEvents: [series({})] }
		});
		expect(screen.queryByText('Deaths in this pull')).toBeNull();
	});
});
