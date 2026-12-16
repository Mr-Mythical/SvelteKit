import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { registry } from 'chart.js';
import DamageChart from '../charts/damageChart.svelte';
import { resetChartDataRequests } from '$lib/raid/chartDataCache';
import type { CastEvent, Player, Series } from '$lib/types/apiTypes';
import { lastChart, resetLastChart } from './stubs/chartStubState';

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

// Tranquility, a healer cooldown the chart draws a marker for.
const healerCooldown: CastEvent = {
	timestamp: 1_001_000,
	type: 'cast',
	sourceID: 7,
	targetID: 7,
	abilityGameID: 740,
	abilityName: 'Tranquility',
	fight: 1
};

type StubDataset = { label?: string; hidden?: boolean };
type LegendClick = (event: unknown, item: { datasetIndex?: number; text: string }) => void;

function chartState() {
	const data = lastChart.data as { datasets: StubDataset[] };
	const options = lastChart.options as {
		plugins: {
			legend: { onClick: LegendClick };
			annotation: { annotations: unknown[] };
		};
	};
	return { datasets: data.datasets, options };
}

function clickLegend(text: string) {
	const { datasets, options } = chartState();
	const datasetIndex = datasets.findIndex((dataset) => dataset.label === text);
	// Chart.js calls this with the legend as `this`; the handler must not need it.
	options.plugins.legend.onClick.call(
		{},
		{},
		{
			datasetIndex: datasetIndex < 0 ? undefined : datasetIndex,
			text
		}
	);
}

function isHidden(label: string) {
	return chartState().datasets.find((dataset) => dataset.label === label)?.hidden;
}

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
		resetLastChart();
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

	it('hides a healer line and their cooldown markers from one legend click', async () => {
		render(DamageChart, {
			props: {
				encounterId: UNKNOWN_ENCOUNTER,
				damageEvents: [series({})],
				healingEvents: [series({ name: 'Brightmend', guid: 100 })],
				allHealers: [healer],
				castEvents: [healerCooldown]
			}
		});
		await screen.findByRole('img');
		await tick();
		expect(chartState().options.plugins.annotation.annotations).toHaveLength(1);
		expect(isHidden('Brightmend')).toBe(false);

		clickLegend('Brightmend');
		await tick();
		// The hidden flag is on the rebuilt dataset itself, so it survives
		// svelte-chartjs handing the chart fresh dataset objects.
		expect(isHidden('Brightmend')).toBe(true);
		expect(chartState().options.plugins.annotation.annotations).toHaveLength(0);

		clickLegend('Brightmend');
		await tick();
		expect(isHidden('Brightmend')).toBe(false);
		expect(chartState().options.plugins.annotation.annotations).toHaveLength(1);
	});

	it('keeps a hidden line hidden when the deaths legend is toggled', async () => {
		render(DamageChart, {
			props: { encounterId: UNKNOWN_ENCOUNTER, damageEvents: [series({})] }
		});
		await screen.findByRole('img');
		await tick();

		clickLegend('Damage taken');
		await tick();
		expect(isHidden('Damage taken')).toBe(true);

		clickLegend('Deaths');
		await tick();
		expect(isHidden('Damage taken')).toBe(true);
		expect(isHidden('Effective healing')).toBe(false);
	});

	it('draws no world average and fetches none for a pull with no difficulty', async () => {
		render(DamageChart, {
			props: { encounterId: UNKNOWN_ENCOUNTER, damageEvents: [series({})], difficulty: undefined }
		});

		const chart = await screen.findByRole('img');
		await tick();
		const labels = chart.getAttribute('data-datasets')?.split('|') ?? [];
		expect(labels).not.toContain('Heroic world average');
		expect(labels).not.toContain('Mythic world average');
		expect(fetch).not.toHaveBeenCalled();
	});

	it('emphasises the pull difficulty and fetches the other one to compare', async () => {
		render(DamageChart, {
			props: {
				encounterId: UNKNOWN_ENCOUNTER,
				damageEvents: [series({})],
				difficulty: 'heroic',
				averageDamageLine: [{ time_seconds: 0, avg: 1 }]
			}
		});

		await screen.findByRole('img');
		await tick();
		const datasets = (lastChart.data as { datasets: (StubDataset & { borderWidth?: number })[] })
			.datasets;
		const width = (label: string) => datasets.find((d) => d.label === label)?.borderWidth;
		expect(width('Heroic world average')).toBe(2);
		expect(width('Mythic world average')).toBeLessThan(2);
		const urls = vi.mocked(fetch).mock.calls.map(([input]) => String(input));
		expect(urls).toEqual([`/api/damage-average?bossId=${UNKNOWN_ENCOUNTER}&difficulty=5`]);
	});

	it('uses sentence case in the tooltip headings', async () => {
		render(DamageChart, {
			props: { encounterId: UNKNOWN_ENCOUNTER, damageEvents: [series({})], bossEvents: [bossCast] }
		});
		await screen.findByRole('img');
		await tick();

		const options = lastChart.options as {
			plugins: {
				title: { text: string };
				tooltip: { callbacks: { afterBody: (context: { dataIndex: number }[]) => string[] } };
			};
		};
		expect(options.plugins.title.text).toBe('Damage taken and healing done over time');
		expect(options.plugins.tooltip.callbacks.afterBody([{ dataIndex: 1 }])).toContain(
			'Boss abilities:'
		);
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
			render(DamageChart, {
				props: { encounterId: UNKNOWN_ENCOUNTER, damageEvents: [series({})] }
			});
			await screen.findByRole('img');
			expect((lastChart.options as { animation?: unknown }).animation).toBe(false);
		} finally {
			spy.mockRestore();
		}
	});
});
