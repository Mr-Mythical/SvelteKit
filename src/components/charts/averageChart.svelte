<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { Chart } from 'svelte-chartjs';
	import {
		Chart as ChartJS,
		LineElement,
		BarElement,
		PointElement,
		CategoryScale,
		LinearScale,
		Tooltip,
		Legend,
		LineController,
		BarController,
		Title,
		Filler
	} from 'chart.js';
	import type { Chart as ChartInstance, ChartData, ChartOptions, Plugin } from 'chart.js';
	import { backgroundColorPlugin } from '$lib/ui/chartCanvasPlugin';
	import { createChartZoom, formatZoomLabel, loadZoomPlugin } from '$lib/ui/chartZoom';
	import { chartAnimation } from '$lib/ui/reducedMotion';
	import { logClientError } from '$lib/clientLog';
	import { RaidDifficulty, type ChartDifficulty } from '$lib/raidDifficulty';
	import {
		keepSampledPoints,
		loadDamageAverage,
		loadDeathHotspots,
		type DeathHotspotRow
	} from '$lib/raid/chartDataCache';
	import { deathRateBySecond } from '$lib/raid/hotspots';

	interface Props {
		encounterId: number;
		encounterName?: string;
		difficulty?: ChartDifficulty | number;
	}

	let { encounterId, encounterName = 'Unknown encounter', difficulty = 'heroic' }: Props = $props();
	let difficultyId = $derived(RaidDifficulty.resolve(difficulty).id);

	const DEATH_LINE_COLOR = 'hsl(348, 75%, 81%)';
	const DEATHS_LABEL = 'Deaths per kill';
	const LOAD_ERROR_MESSAGE = 'Damage data could not be loaded. Try again later.';

	// The dark card behind the chart is passed to this chart only. Registered
	// globally it would also paint the transparent boss preview thumbnails.
	const chartPlugins = [backgroundColorPlugin] as Plugin<'line' | 'bar'>[];

	ChartJS.register(
		LineElement,
		BarElement,
		PointElement,
		CategoryScale,
		LinearScale,
		Tooltip,
		Legend,
		LineController,
		BarController,
		Title,
		Filler
	);

	let chartData: ChartData<'line' | 'bar', number[], string> = $state({
		labels: [],
		datasets: []
	});

	// Starts true so the server render and the first client render already
	// show the loading state in the full-height box, instead of an empty
	// chart that collapses and then grows again.
	let loading = $state(true);
	let error: string | null = $state(null);
	let activeFetchId = 0;

	let zoomLabel = $state(formatZoomLabel(1));
	let zoomAnnouncement = $state('');
	let chartInstance = $state<ChartInstance<'line' | 'bar'> | null>(null);
	let zoomStatus = $state<'loading' | 'ready' | 'failed'>('loading');

	const chartZoom = createChartZoom({
		// The visible label follows every frame; screen readers hear the
		// level once the gesture ends.
		onLevel: (label) => {
			zoomLabel = label;
		},
		onSettled: (label) => {
			zoomAnnouncement = label;
		}
	});

	onMount(async () => {
		zoomStatus = (await loadZoomPlugin()) ? 'ready' : 'failed';
	});

	onDestroy(() => chartZoom.destroy());

	function formatSeconds(totalSeconds: number) {
		const minutes = Math.floor(totalSeconds / 60);
		const seconds = Math.floor(totalSeconds % 60);
		return `${minutes}:${seconds.toString().padStart(2, '0')}`;
	}

	/** Whole numbers with separators; a real 0 prints as 0, not as missing. */
	function formatAmount(value: unknown) {
		return typeof value === 'number' && Number.isFinite(value)
			? Math.round(value).toLocaleString()
			: 'N/A';
	}

	const options: ChartOptions<'line' | 'bar'> = $state({
		responsive: true,
		maintainAspectRatio: false,
		// Chart.js animates the canvas itself, which the site's reduced-motion
		// CSS cannot reach.
		animation: chartAnimation(),
		plugins: {
			title: {
				display: true,
				text: '',
				color: '#FFF9F5',
				font: { size: 18 }
			},
			tooltip: {
				mode: 'index',
				intersect: false,
				callbacks: {
					// The x axis is a category axis, so parsed.x is the point index.
					// The label holds the real second.
					title: (context) => {
						const seconds = Number(context[0]?.label);
						return Number.isFinite(seconds) ? formatSeconds(seconds) : '';
					},
					label: (context) => {
						const value = context.parsed.y;
						if (value == null) return '';
						const data = context.chart.data.datasets;

						if (context.dataset.label === DEATHS_LABEL) {
							return `${DEATHS_LABEL}: ${Number(value.toFixed(3)).toLocaleString()}`;
						}

						switch (context.datasetIndex) {
							case 0:
								return `Average: ${formatAmount(value)}`;
							case 1:
								return `Standard deviation range: ${formatAmount(data[2].data[context.dataIndex])} - ${formatAmount(value)}`;
							case 3:
								return `Confidence interval range: ${formatAmount(data[4].data[context.dataIndex])} - ${formatAmount(value)}`;
							default:
								return '';
						}
					}
				}
			},
			legend: {
				display: true,
				position: 'top',
				labels: {
					color: '#FFF9F5',
					font: { size: 12 },
					filter: (item) => !!item.text
				}
			}
		},
		scales: {
			x: {
				title: {
					display: true,
					text: 'Time (mm:ss)',
					color: '#FFF9F5'
				},
				ticks: {
					color: '#FFF9F5',
					// On a category axis the tick value is the index; read the label
					// so the time stays right if the data starts late or skips seconds.
					callback: function (value) {
						const seconds = Number(this.getLabelForValue(Number(value)));
						return Number.isFinite(seconds) ? formatSeconds(seconds) : '';
					}
				},
				grid: { color: '#444444' }
			},
			y: {
				title: {
					display: true,
					text: 'Damage taken',
					color: '#FFF9F5'
				},
				ticks: {
					color: '#FFF9F5',
					callback: (value) => {
						if (Number(value) >= 1e6) return `${(Number(value) / 1e6).toFixed(1)}M`;
						if (Number(value) >= 1e3) return `${(Number(value) / 1e3).toFixed(1)}K`;
						return Number(value);
					}
				},
				grid: { color: '#555555' }
			},
			yDeaths: {
				position: 'right',
				beginAtZero: true,
				title: {
					display: true,
					text: DEATHS_LABEL,
					color: DEATH_LINE_COLOR
				},
				ticks: {
					color: DEATH_LINE_COLOR,
					callback: (value) => Number(Number(value).toFixed(2))
				},
				grid: { drawOnChartArea: false }
			}
		}
	});

	// Zoom options are added once the plugin has loaded; before that Chart.js
	// has no zoom plugin to read them.
	$effect(() => {
		if (zoomStatus !== 'ready') return;
		options.plugins = options.plugins ?? {};
		options.plugins.zoom = chartZoom.options;
	});

	function movingAverage(arr: number[], windowSize: number) {
		const result = [];
		const halfWindow = Math.floor(windowSize / 2);

		for (let i = 0; i < arr.length; i++) {
			const start = Math.max(0, i - halfWindow);
			const end = Math.min(arr.length, i + halfWindow + 1);

			let sum = 0;
			for (let j = start; j < end; j++) {
				sum += arr[j];
			}
			result.push(sum / (end - start));
		}

		return result;
	}

	/** Death bars are extra; the chart still draws without them. */
	async function fetchDeathRate(id: number, diffId: number): Promise<DeathHotspotRow[]> {
		try {
			return await loadDeathHotspots(id, diffId);
		} catch (err) {
			logClientError('averageChart', 'death-hotspots fetch failed', err);
			return [];
		}
	}

	async function fetchData(id: number, diffId: number) {
		// The boss page reuses this component when moving between bosses and
		// difficulties, so each load clears the last one's state, and a
		// response for an earlier boss that arrives late is dropped.
		const fetchId = ++activeFetchId;
		loading = true;
		error = null;
		chartData = { labels: [], datasets: [] };
		// The new chart mounts fully zoomed out, so the label must say so too.
		zoomLabel = formatZoomLabel(1);
		zoomAnnouncement = '';
		try {
			const [averages, deathRecords] = await Promise.all([
				loadDamageAverage(id, diffId),
				fetchDeathRate(id, diffId)
			]);
			if (fetchId !== activeFetchId) return;

			const filteredData = keepSampledPoints(averages);
			const deathBySecond = deathRateBySecond(deathRecords);

			const windowSize = 10;

			const avgArray = filteredData.map((d) => d.avg);
			const stdArray = filteredData.map((d) => d.std);
			const ciArray = filteredData.map((d) => d.ci);
			const deathBars = filteredData.map((d) => deathBySecond.get(d.time_seconds) ?? 0);

			const smoothedAvg = movingAverage(avgArray, windowSize);
			const smoothedStd = movingAverage(stdArray, windowSize);
			const smoothedCi = movingAverage(ciArray, windowSize);

			chartData = {
				labels: filteredData.map((d) => d.time_seconds.toString()),
				datasets: [
					{
						label: 'Average damage',
						data: smoothedAvg,
						borderColor: '#4299e1',
						backgroundColor: '#4299e1',
						fill: false,
						pointRadius: 0,
						tension: 0.4
					},
					{
						label: 'Standard deviation',
						data: smoothedAvg.map((avg, index) => Math.max(0, avg + smoothedStd[index])),
						borderColor: 'transparent',
						backgroundColor: 'rgba(66, 153, 225, 0.4)',
						fill: {
							target: '+1',
							above: 'rgba(66, 153, 225, 0.4)',
							below: 'rgba(66, 153, 225, 0.4)'
						},
						pointRadius: 0,
						tension: 0.4
					},
					{
						data: smoothedAvg.map((avg, index) => Math.max(0, avg - smoothedStd[index])),
						borderColor: 'transparent',
						backgroundColor: 'rgba(66, 153, 225, 0.1)',
						fill: false,
						pointRadius: 0,
						tension: 0.4
					},
					{
						label: 'Confidence interval',
						data: smoothedAvg.map((avg, index) => Math.max(0, avg + smoothedCi[index])),
						borderColor: 'transparent',
						backgroundColor: 'rgba(245, 101, 101, 0.6)',
						fill: {
							target: '+1',
							above: 'rgba(245, 101, 101, 0.6)',
							below: 'rgba(245, 101, 101, 0.6)'
						},
						pointRadius: 0,
						tension: 0.4
					},
					{
						data: smoothedAvg.map((avg, index) => Math.max(0, avg - smoothedCi[index])),
						borderColor: 'transparent',
						backgroundColor: 'rgba(245, 101, 101, 0.1)',
						fill: false,
						pointRadius: 0,
						tension: 0.4
					},
					{
						label: DEATHS_LABEL,
						type: 'bar',
						data: deathBars,
						borderColor: DEATH_LINE_COLOR,
						backgroundColor: 'hsl(348 75% 81% / 0.45)',
						borderWidth: 1,
						barPercentage: 1,
						categoryPercentage: 1,
						order: 99,
						yAxisID: 'yDeaths'
					}
				]
			};
		} catch (err) {
			// The details go to the console; visitors get a plain message, never
			// server or parser text.
			logClientError('averageChart', 'fetch failed', err);
			if (fetchId === activeFetchId) error = LOAD_ERROR_MESSAGE;
		} finally {
			if (fetchId === activeFetchId) loading = false;
		}
	}

	$effect(() => {
		if (options.plugins?.title) {
			options.plugins.title.text = encounterName;
		}
	});

	$effect(() => {
		if (encounterId) {
			void fetchData(encounterId, difficultyId);
		} else {
			loading = false;
		}
	});

	let isEmpty = $derived(!loading && !error && (chartData.labels?.length ?? 0) === 0);
</script>

<div class="chart-container">
	<div
		class="relative container mx-auto flex h-[32rem] w-full items-center justify-center p-4 xl:h-[40rem] 2xl:h-[50rem]"
	>
		{#if loading}
			<p class="state-message" role="status">Loading damage data…</p>
		{:else if error}
			<p class="state-message error-message" role="alert">{error}</p>
		{:else if isEmpty}
			<p class="state-message" role="status">No kills logged for this difficulty yet.</p>
		{:else}
			{#if zoomStatus !== 'failed'}
				<div class="zoom-controls">
					<button
						class="zoom-btn"
						onclick={() => chartZoom.zoomOut(chartInstance)}
						disabled={zoomStatus !== 'ready'}
						title="Zoom out"
						aria-label="Zoom out"
					>
						−
					</button>
					<span class="zoom-label">{zoomLabel}</span>
					<button
						class="zoom-btn"
						onclick={() => chartZoom.zoomIn(chartInstance)}
						disabled={zoomStatus !== 'ready'}
						title="Zoom in"
						aria-label="Zoom in"
					>
						+
					</button>
					<button
						class="zoom-btn zoom-reset"
						onclick={() => chartZoom.resetZoom(chartInstance)}
						disabled={zoomStatus !== 'ready'}
						title="Reset zoom"
						aria-label="Reset zoom"
					>
						↺
					</button>
					<span class="sr-only" aria-live="polite">{zoomAnnouncement}</span>
				</div>
			{/if}
			<Chart
				type="line"
				data={chartData}
				{options}
				plugins={chartPlugins}
				bind:chart={chartInstance}
				role="img"
				aria-label={`Average damage taken per second and deaths per kill for ${encounterName}`}
			/>
		{/if}
	</div>
</div>

<style>
	.state-message {
		margin: 0;
		font-size: 0.9375rem;
		color: hsl(var(--muted-foreground));
		text-align: center;
	}

	.error-message {
		color: oklch(0.65 0.18 25);
	}

	.zoom-controls {
		position: absolute;
		top: 1.25rem;
		right: 1.5rem;
		z-index: 10;
		display: flex;
		align-items: center;
		gap: 0.25rem;
	}

	.zoom-label {
		padding: 0.2rem 0.6rem;
		border-radius: 9999px;
		font-size: 0.7rem;
		font-weight: 600;
		letter-spacing: 0.02em;
		color: hsl(var(--foreground));
		background: hsl(var(--card) / 0.9);
		border: 1px solid hsl(var(--border));
		backdrop-filter: blur(6px);
	}

	.zoom-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 1.5rem;
		height: 1.5rem;
		border-radius: 9999px;
		border: 1px solid hsl(var(--border));
		background: hsl(var(--card) / 0.9);
		backdrop-filter: blur(6px);
		color: hsl(var(--foreground));
		font-size: 0.85rem;
		line-height: 1;
		cursor: pointer;
		transition: background 0.15s;
	}

	.zoom-btn:hover:not(:disabled) {
		background: hsl(var(--accent) / 0.85);
	}

	.zoom-btn:disabled {
		cursor: default;
		opacity: 0.5;
	}

	.zoom-reset {
		font-size: 0.75rem;
	}
</style>
