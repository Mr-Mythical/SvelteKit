<script lang="ts">
	import { Chart } from 'svelte-chartjs';
	import {
		Chart as ChartJS,
		LineElement,
		PointElement,
		CategoryScale,
		LinearScale,
		LineController,
		Filler
	} from 'chart.js';
	import type { ChartData, ChartOptions } from 'chart.js';
	import { logClientError } from '$lib/clientLog';
	import { RaidDifficulty, type ChartDifficulty } from '$lib/raidDifficulty';
	import {
		keepSampledPoints,
		loadDamageAverage,
		type DamageAverageRecord
	} from '$lib/raid/chartDataCache';

	interface Props {
		bossId: number;
		/** Highlight this difficulty; both Heroic and Mythic series still load. */
		difficulty?: ChartDifficulty | number;
	}

	let { bossId, difficulty = 'heroic' }: Props = $props();
	let emphasized = $derived(RaidDifficulty.resolve(difficulty).name);

	let chartData: ChartData<'line', number[], string> | null = $state(null);

	let loading = $state(true);

	ChartJS.register(LineElement, PointElement, CategoryScale, LinearScale, LineController, Filler);

	const options: ChartOptions<'line'> = {
		responsive: true,
		maintainAspectRatio: false,
		scales: {
			x: {
				display: false
			},
			y: {
				display: false
			}
		},
		plugins: {
			legend: {
				display: false
			},
			tooltip: {
				enabled: false
			}
		},
		elements: {
			point: {
				radius: 0
			},
			line: {
				tension: 0.4
			}
		},
		interaction: {
			mode: 'index',
			intersect: false
		}
	};

	/**
	 * Reads through the cache shared with the boss page and the log page: an
	 * empty answer (a boss with no kills yet) is not stored, so the full chart
	 * is not left empty once kills arrive.
	 */
	async function loadSeries(id: number, diff: ChartDifficulty): Promise<DamageAverageRecord[]> {
		return keepSampledPoints(await loadDamageAverage(id, diff));
	}

	async function loadChart(id: number, primary: ChartDifficulty) {
		loading = true;
		chartData = null;
		try {
			const loaded = await Promise.all(
				RaidDifficulty.covered.map(async (diff) => {
					try {
						return [diff, await loadSeries(id, diff)] as const;
					} catch (err) {
						logClientError('bossPreviewChart', `failed to load ${diff} preview series`, err);
						return [diff, [] as DamageAverageRecord[]] as const;
					}
				})
			);

			if (id !== bossId || primary !== emphasized) return;

			const series = Object.fromEntries(loaded) as Record<ChartDifficulty, DamageAverageRecord[]>;
			const aligned = RaidDifficulty.alignAverages(series);
			if (aligned.labels.length === 0) return;

			chartData = {
				labels: aligned.labels,
				datasets: RaidDifficulty.covered.map((diff) => {
					const style = RaidDifficulty.seriesStyle(diff);
					return {
						label: RaidDifficulty.label(diff),
						data: aligned.values[diff],
						borderColor: style.borderColor,
						backgroundColor: style.backgroundColor,
						borderDash: style.borderDash,
						borderWidth: diff === primary ? 2 : 1.5,
						fill: false,
						spanGaps: true
					};
				})
			};
		} catch (err) {
			logClientError('bossPreviewChart', 'failed to load preview chart', err);
		} finally {
			if (id === bossId && primary === emphasized) loading = false;
		}
	}

	$effect(() => {
		void loadChart(bossId, emphasized);
	});
</script>

<!--
	Every caller shows the preview as decoration next to the boss name (inside
	the boss link on /raid), so it is hidden from screen readers here rather
	than adding chart text to each link's name.
-->
<div class="h-full w-full" aria-hidden="true">
	{#if loading}
		<div class="flex h-full w-full items-center justify-center">
			<div
				class="border-primary h-4 w-4 animate-spin rounded-full border-2 border-t-transparent"
			></div>
		</div>
	{:else if chartData}
		<Chart type="line" data={chartData} {options} />
	{:else}
		<div class="text-muted-foreground flex h-full w-full items-center justify-center text-xs">
			No data yet
		</div>
	{/if}
</div>
