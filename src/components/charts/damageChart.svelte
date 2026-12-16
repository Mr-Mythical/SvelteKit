<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { base } from '$app/paths';
	import { Chart } from 'svelte-chartjs';
	import annotationPlugin from 'chartjs-plugin-annotation';
	import {
		Chart as ChartJS,
		LineElement,
		PointElement,
		CategoryScale,
		LinearScale,
		Tooltip,
		Legend,
		LineController,
		Title,
		Filler
	} from 'chart.js';
	import type {
		Chart as ChartInstance,
		ChartData,
		ChartDataset,
		ChartOptions,
		LegendItem,
		Plugin
	} from 'chart.js';
	import type { AnnotationOptions } from 'chartjs-plugin-annotation';
	import type { CastEvent, Series, Player, DeathEvent, BossAbility } from '$lib/types/apiTypes';
	import { backgroundColorPlugin } from '$lib/ui/chartCanvasPlugin';
	import { abilityColors } from '$lib/ui/classColors';
	import { buildBossAbilityGroups } from '$lib/ui/abilityMetadata';
	import { createChartZoom, loadZoomPlugin } from '$lib/ui/chartZoom';
	import { chartAnimation } from '$lib/ui/reducedMotion';
	import { plural } from '$lib/ui/plural';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import { bosses } from '$lib/types/bossData';
	import { RaidDifficulty, type AveragePoint, type ChartDifficulty } from '$lib/raidDifficulty';
	import { keepSampledPoints, loadDamageAverage } from '$lib/raid/chartDataCache';
	import {
		bucketByIndex,
		buildChartSeries,
		enabledBossAbilityIds as pickEnabledAbilityIds,
		getSpecAbilityName,
		healerIconOffsets,
		indexBossAbilityGroups,
		pickTimelineSeries,
		toggleHiddenHealer,
		toggleHiddenLabel,
		type ChartSeries
	} from '$lib/raid/damageChartSeries';

	interface Props {
		damageEvents?: Series[];
		healingEvents?: Series[];
		castEvents?: CastEvent[];
		bossEvents?: CastEvent[];
		deathEvents?: DeathEvent[];
		bossAbilities?: BossAbility[];
		averageDamageLine?: AveragePoint[];
		/**
		 * The pull's difficulty. Left out (Normal and Raid Finder pulls, which
		 * have no world average), no difficulty is emphasised and no average
		 * line is drawn or fetched.
		 */
		difficulty?: ChartDifficulty | number;
		encounterId: number;
		allHealers?: Player[];
		/**
		 * @deprecated Ignored. The deaths table is its own component
		 * (charts/deathTable.svelte) so the page can place it next to other panels.
		 */
		showDeathsSection?: boolean;
	}

	let {
		damageEvents = [],
		healingEvents = [],
		castEvents = [],
		bossEvents = [],
		deathEvents = [],
		bossAbilities = [],
		averageDamageLine = [],
		difficulty,
		encounterId,
		allHealers = []
	}: Props = $props();

	const DEATH_LEGEND_TEXT = 'Deaths';
	const deathLegendStroke = 'rgba(220, 38, 38, 0.95)';

	// The dark card behind the chart is passed to this chart only. Registered
	// globally it would also paint the transparent boss preview thumbnails.
	const chartPlugins = [backgroundColorPlugin] as Plugin<'line'>[];

	ChartJS.register(
		LineElement,
		PointElement,
		CategoryScale,
		LinearScale,
		Tooltip,
		Legend,
		LineController,
		Title,
		Filler,
		annotationPlugin
	);

	let zoomLabel = $state('Zoom 100%');
	let zoomAnnouncement = $state('');
	let chartInstance = $state<ChartInstance<'line'> | null>(null);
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

	let chartData: ChartData<'line', number[], string> = $state({
		labels: [],
		datasets: []
	});

	let showDeathEvents = $state(true);
	// Which lines the visitor hid from the legend. This lives here, not in
	// Chart.js's dataset meta: svelte-chartjs gives the chart fresh dataset
	// objects whenever data or options change, Chart.js keys a line's legend
	// visibility by dataset object, and so a hidden line came back on the next
	// redraw. Each rebuilt dataset carries `hidden` from these sets instead.
	// Healer lines are keyed by actor id so their cooldown markers hide too.
	let hiddenHealerSourceIds = $state<ReadonlySet<number>>(new Set());
	let hiddenLineLabels = $state<ReadonlySet<string>>(new Set());
	/** Healer actor id for each dataset index, so a legend click can find the healer. */
	let datasetHealerIds: (number | undefined)[] = [];

	let currentBoss = $derived(bosses.find((boss) => boss.id === encounterId));
	let bossAbilityFilters: Record<string, boolean> = $state({});
	// Only read and written inside the effect below; they need no reactivity.
	let previousEncounterId: number | null = null;
	let previousAbilityKeySet = '';

	let staticBossAbilities = $derived(
		bossAbilities.map((ability) => ({
			id: ability.id,
			name: ability.name,
			icon: ability.icon,
			iconUrl: ability.iconUrl
		}))
	);

	let bossAbilityGroups = $derived(
		buildBossAbilityGroups(bossEvents, {
			encounterId,
			staticAbilities: staticBossAbilities
		})
	);

	let bossAbilityGroupById = $derived(indexBossAbilityGroups(bossAbilityGroups));

	let enabledBossAbilityIds = $derived(
		pickEnabledAbilityIds(bossAbilityGroups, bossAbilityFilters)
	);

	// The x axis follows the damage series, or the healing series when a pull
	// has no damage data.
	let timelineSeries = $derived(pickTimelineSeries(damageEvents, healingEvents));
	let timelineStart = $derived(timelineSeries?.pointStart ?? 0);
	let pointInterval = $derived(timelineSeries?.pointInterval || 1000);

	function toTimelineIndex(timestamp: number) {
		return Math.round((timestamp - timelineStart) / pointInterval);
	}

	function bucketOnTimeline<T extends { timestamp: number }>(events: T[]) {
		return bucketByIndex(timelineSeries ? events : [], toTimelineIndex);
	}

	let specCastEventsByIndex = $derived(bucketOnTimeline(castEvents));
	let bossCastEventsByIndex = $derived(bucketOnTimeline(bossEvents));
	let deathEventsByIndex = $derived(bucketOnTimeline(deathEvents));

	let sortedDeathEvents = $derived(
		[...deathEvents].sort((left, right) => left.timestamp - right.timestamp)
	);

	let fightDifficulty = $derived<ChartDifficulty | null>(
		difficulty === undefined ? null : RaidDifficulty.resolve(difficulty).name
	);
	let comparisonAverageLine = $state<AveragePoint[]>([]);

	let averageDamageByDifficulty = $derived.by(() => {
		const mapped: Record<ChartDifficulty, Map<number, number>> = {
			heroic: new Map(),
			mythic: new Map()
		};
		if (!fightDifficulty) return mapped;
		for (const point of averageDamageLine) {
			mapped[fightDifficulty].set(point.time_seconds, point.avg);
		}
		for (const point of comparisonAverageLine) {
			mapped[RaidDifficulty.other(fightDifficulty)].set(point.time_seconds, point.avg);
		}
		return mapped;
	});

	let comparisonRequestId = 0;

	/**
	 * The other difficulty's world average, read through the same cache the
	 * boss pages use, so stepping through pulls of one boss does not ask the
	 * server again for every pull.
	 */
	async function loadComparisonAverage(id: number, diff: ChartDifficulty) {
		const requestId = ++comparisonRequestId;
		comparisonAverageLine = [];
		try {
			const records = keepSampledPoints(await loadDamageAverage(id, diff));
			if (requestId !== comparisonRequestId) return;
			comparisonAverageLine = records.map((point) => ({
				time_seconds: point.time_seconds,
				avg: point.avg
			}));
		} catch (err) {
			// The comparison line is optional; the chart works without it.
			console.warn('[damageChart] comparison average failed to load', err);
		}
	}

	$effect(() => {
		if (fightDifficulty) {
			void loadComparisonAverage(encounterId, RaidDifficulty.other(fightDifficulty));
		} else {
			// No world average to compare a Normal or Raid Finder pull with;
			// the request id bump drops any answer still on its way.
			comparisonRequestId += 1;
			comparisonAverageLine = [];
		}
	});

	// Start each boss with its default ability filters. This keys on the
	// encounter id rather than on bossData, so reports for a boss the site has
	// no notes for still get each group's default.
	$effect(() => {
		const abilityKeySet = bossAbilityGroups.map((group) => group.key).join('|');
		if (previousEncounterId === encounterId && previousAbilityKeySet === abilityKeySet) return;

		previousEncounterId = encounterId;
		previousAbilityKeySet = abilityKeySet;
		bossAbilityFilters = Object.fromEntries(
			bossAbilityGroups.map((group) => [group.key, group.defaultVisible])
		);
	});

	function getBossAbilityName(abilityGameID: number): string | null {
		const grouped = bossAbilityGroupById.get(abilityGameID);
		if (grouped) return grouped.name;

		const fromApi = bossAbilities.find((ability) => ability.id === abilityGameID);
		if (fromApi) return fromApi.name;

		const found = currentBoss?.abilities.find((ability) => ability.id === abilityGameID);
		return found ? found.name : null;
	}

	function formatDeathCause(event: DeathEvent) {
		return (
			event.abilityName ||
			(event.abilityGameID ? `Ability ${event.abilityGameID}` : 'Unknown source')
		);
	}

	function formatDeathLabelName(event: DeathEvent) {
		const trimmedName = event.targetName?.trim();
		if (trimmedName && trimmedName.length > 0) {
			return trimmedName;
		}

		if (typeof event.targetID === 'number') {
			return `Player ${event.targetID}`;
		}

		return 'Unknown Player';
	}

	function formatSeconds(totalSeconds: number) {
		const minutes = Math.floor(totalSeconds / 60);
		const seconds = Math.floor(totalSeconds % 60);
		return `${minutes}:${seconds.toString().padStart(2, '0')}`;
	}

	function largestValue(values: readonly number[]): number {
		let max = 0;
		for (const value of values) if (Number.isFinite(value) && value > max) max = value;
		return max;
	}

	function calculateSuggestedMax(damageEvents: Series[], healingEvents: Series[]): number {
		const maxDamage = largestValue(damageEvents[0]?.data ?? []);
		const maxHealing = healingEvents.reduce(
			(max, series) => Math.max(max, largestValue(series.data ?? [])),
			0
		);
		return Math.max(maxDamage, maxHealing) * 1.2;
	}

	let suggestedYAxisMax = $derived(calculateSuggestedMax(damageEvents, healingEvents) * 1.3);

	const options: ChartOptions<'line'> & {
		plugins: { annotation: { annotations: AnnotationOptions[] } };
	} = $state({
		responsive: true,
		// Fill the fixed-height box. With the default 2:1 ratio the canvas is
		// about 170px tall on a phone inside a 512px box.
		maintainAspectRatio: false,
		// Chart.js animates the canvas itself, which the site's reduced-motion
		// CSS cannot reach.
		animation: chartAnimation(),
		plugins: {
			title: {
				display: true,
				text: 'Damage taken and healing done over time',
				color: '#FFF9F5'
			},
			tooltip: {
				mode: 'index',
				intersect: false,
				callbacks: {
					title: function (context) {
						const index = context[0].dataIndex;
						return formatSeconds((index * pointInterval) / 1000);
					},
					label: function (context) {
						const label = context.dataset.label || '';
						const value = context.raw as number;
						return `${label}: ${value.toLocaleString()}`;
					},
					afterBody: function (context) {
						const index = context[0].dataIndex;
						const lines: string[] = [];
						const specEvents = specCastEventsByIndex.get(index) ?? [];
						if (specEvents.length > 0) {
							lines.push('Spec abilities:');
							for (const e of specEvents) {
								lines.push(
									`- ${getSpecAbilityName(e.abilityGameID) || `Ability ${e.abilityGameID}`}`
								);
							}
						}
						const bossEvt = bossCastEventsByIndex.get(index) ?? [];
						if (bossEvt.length > 0) {
							lines.push('Boss abilities:');
							for (const e of bossEvt) {
								lines.push(
									`- ${getBossAbilityName(e.abilityGameID) || `Ability ${e.abilityGameID}`}`
								);
							}
						}
						const deathsAtSecond = deathEventsByIndex.get(index) ?? [];
						if (deathsAtSecond.length > 0) {
							lines.push('Deaths:');
							for (const event of deathsAtSecond) {
								lines.push(`- ${event.targetName} (${formatDeathCause(event)})`);
							}
						}
						return lines;
					}
				}
			},
			legend: {
				display: true,
				position: 'top',
				labels: {
					color: '#FFF9F5',
					generateLabels(chart) {
						const baseLabels = ChartJS.defaults.plugins.legend.labels.generateLabels(chart);
						const deathLegendItem: LegendItem = {
							text: DEATH_LEGEND_TEXT,
							fillStyle: 'rgba(220, 38, 38, 0.18)',
							fontColor: '#FFF9F5',
							strokeStyle: deathLegendStroke,
							lineWidth: 2,
							hidden: !showDeathEvents,
							lineDash: [6, 4],
							pointStyle: false,
							rotation: 0
						};
						return [...baseLabels, deathLegendItem];
					}
				},
				// Only flips Svelte state. The rebuilt datasets carry `hidden`, and
				// svelte-chartjs redraws the chart when they change.
				onClick: function (_event, legendItem) {
					if (legendItem.text === DEATH_LEGEND_TEXT) {
						showDeathEvents = !showDeathEvents;
						return;
					}
					const datasetIndex = legendItem.datasetIndex;
					if (datasetIndex === undefined) return;
					const healerId = datasetHealerIds[datasetIndex];
					if (healerId !== undefined) {
						// Hiding a healer's line also hides their cooldown markers.
						hiddenHealerSourceIds = toggleHiddenHealer(
							hiddenHealerSourceIds,
							healerId,
							!hiddenHealerSourceIds.has(healerId)
						);
					} else if (legendItem.text) {
						hiddenLineLabels = toggleHiddenLabel(hiddenLineLabels, legendItem.text);
					}
				}
			},
			annotation: {
				annotations: []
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
					// Labels are built from the point index, so the tick value
					// (the index on a category axis) maps straight to time.
					callback: function (tickValue: string | number) {
						if (typeof tickValue === 'number') {
							return formatSeconds((tickValue * pointInterval) / 1000);
						}
						return tickValue;
					}
				},
				grid: {
					color: '#444444'
				}
			},
			y: {
				title: {
					display: true,
					text: 'Amount',
					color: '#FFF9F5'
				},
				ticks: {
					color: '#FFF9F5',
					callback: function (tickValue: string | number) {
						if (typeof tickValue === 'number') {
							if (tickValue >= 1000000) {
								return (tickValue / 1000000).toFixed(1) + 'M';
							} else if (tickValue >= 1000) {
								return (tickValue / 1000).toFixed(1) + 'K';
							}
						}
						return tickValue;
					}
				},
				grid: {
					color: '#555555'
				},
				max: undefined
			}
		}
	});

	$effect(() => {
		options.scales = options.scales || {};
		if (!options.scales.y) return;
		options.scales.y.max = suggestedYAxisMax;
	});

	$effect(() => {
		if (zoomStatus === 'ready') {
			options.plugins.zoom = chartZoom.options;
		}
	});

	function updateChartData(
		processedData: ChartSeries,
		hiddenLabels: ReadonlySet<string>,
		hiddenHealers: ReadonlySet<number>
	) {
		const datasets: ChartDataset<'line', number[]>[] = [
			{
				label: 'Damage taken',
				data: processedData.damageTakenData,
				backgroundColor: 'rgba(255, 99, 132, 0.2)',
				borderColor: 'rgba(255, 99, 132, 1)',
				fill: true,
				pointRadius: 0,
				tension: 0.2
			},
			// Normal and Raid Finder pulls have no world average, so their chart
			// leaves both average lines out of the legend.
			...(fightDifficulty ? RaidDifficulty.covered : []).map((diff) => {
				const style = RaidDifficulty.seriesStyle(diff);
				return {
					label: `${RaidDifficulty.label(diff)} world average`,
					data: processedData.averageDamageByDifficulty[diff],
					backgroundColor: 'transparent',
					borderColor: style.borderColor,
					fill: false,
					pointRadius: 0,
					pointHoverRadius: 0,
					borderWidth: diff === fightDifficulty ? 2 : 1.5,
					borderDash: style.borderDash,
					tension: 0.2,
					spanGaps: true
				};
			}),
			{
				label: 'Effective healing',
				data: processedData.effectiveHealingData,
				backgroundColor: 'rgba(54, 162, 235, 0.2)',
				borderColor: 'rgba(54, 162, 235, 1)',
				fill: true,
				pointRadius: 0,
				tension: 0.2
			}
		];

		const healerIds: (number | undefined)[] = datasets.map(() => undefined);
		for (const healing of processedData.healingSeries) {
			healerIds.push(healing.sourceId);
			datasets.push({
				label: healing.label,
				data: healing.values,
				backgroundColor: 'transparent',
				borderColor: healing.color,
				fill: false,
				pointRadius: 0,
				tension: 0.2,
				hidden: healing.sourceId !== undefined && hiddenHealers.has(healing.sourceId)
			});
		}

		// Non-healer lines keep their legend state by label.
		for (const [index, dataset] of datasets.entries()) {
			if (healerIds[index] === undefined) {
				dataset.hidden = hiddenLabels.has(dataset.label ?? '');
			}
		}

		datasetHealerIds = healerIds;
		chartData = {
			labels: processedData.labels,
			datasets
		};
	}

	// Built apart from the datasets so a legend click does not rebuild the series.
	let chartSeries = $derived(
		buildChartSeries({
			damageEvents,
			healingEvents,
			allHealers,
			averageBySecond: averageDamageByDifficulty
		})
	);

	$effect(() => {
		updateChartData(chartSeries, hiddenLineLabels, hiddenHealerSourceIds);
	});

	// Icons are reused across redraws instead of a new Image per marker per
	// toggle. A plain memo: nothing reads it reactively, so it needs no SvelteMap.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const iconCache = new Map<string, HTMLImageElement>();
	function getAbilityIcon(src: string) {
		let icon = iconCache.get(src);
		if (!icon) {
			icon = new Image(26, 26);
			icon.src = src;
			iconCache.set(src, icon);
		}
		return icon;
	}

	let healerOffsets = $derived(healerIconOffsets(allHealers));

	// The three marker kinds are separate so toggling one (a boss ability, the
	// deaths legend, a healer) does not rebuild the others.
	let castAnnotations = $derived(
		castEvents
			.filter(
				(event) =>
					!hiddenHealerSourceIds.has(event.sourceID) && getSpecAbilityName(event.abilityGameID)
			)
			.map((event): AnnotationOptions => {
				const xValue = toTimelineIndex(event.timestamp);
				return {
					type: 'line',
					xMin: xValue,
					xMax: xValue,
					borderColor: abilityColors[event.abilityGameID] || 'rgba(0, 0, 0, 0.8)',
					borderWidth: 2,
					label: {
						content: getAbilityIcon(`${base}/icons/${event.abilityGameID}.webp`),
						display: true,
						position: 'end',
						yAdjust: healerOffsets.get(event.sourceID) ?? 20,
						backgroundColor: 'transparent'
					}
				};
			})
	);

	let bossAnnotations = $derived(
		bossEvents
			.filter((event) => enabledBossAbilityIds.has(event.abilityGameID))
			.map((event): AnnotationOptions => {
				const xValue = toTimelineIndex(event.timestamp);
				const group = bossAbilityGroupById.get(event.abilityGameID);
				const iconUrl = group?.iconUrl || `${base}/icons/${event.abilityGameID}.webp`;
				return {
					type: 'line',
					xMin: xValue,
					xMax: xValue,
					borderWidth: 0,
					borderColor: 'transparent',
					label: {
						content: getAbilityIcon(iconUrl),
						display: true,
						position: 'end',
						yAdjust: -12,
						backgroundColor: 'transparent'
					}
				};
			})
	);

	let deathAnnotations = $derived(
		showDeathEvents
			? sortedDeathEvents.map((event) => {
					const xValue = toTimelineIndex(event.timestamp);
					return {
						type: 'line',
						xMin: xValue,
						xMax: xValue,
						clip: false,
						drawTime: 'afterDatasetsDraw',
						borderColor: deathLegendStroke,
						borderWidth: 2,
						borderDash: [6, 4],
						label: {
							content: formatDeathLabelName(event),
							display: true,
							position: 'start',
							yAdjust: 0,
							xAdjust: 0,
							textAlign: 'center',
							font: {
								size: 11,
								weight: 600
							},
							padding: { top: 3, right: 6, bottom: 3, left: 6 },
							backgroundColor: 'rgba(127, 29, 29, 0.92)',
							borderRadius: 999,
							color: '#fff7f5'
						}
					} as AnnotationOptions;
				})
			: []
	);

	$effect(() => {
		options.plugins = options.plugins || {};
		options.plugins.annotation = options.plugins.annotation || { annotations: [] };
		options.plugins.annotation.annotations = [
			...castAnnotations,
			...bossAnnotations,
			...deathAnnotations
		];
		chartInstance?.update();
	});

	// A short text version of the chart for screen readers.
	let chartSummary = $derived.by(() => {
		const damage = damageEvents[0]?.data ?? [];
		let peakIndex = -1;
		for (let i = 0; i < damage.length; i += 1) {
			if (peakIndex < 0 || damage[i] > damage[peakIndex]) peakIndex = i;
		}
		const parts: string[] = [];
		if (peakIndex >= 0) {
			parts.push(
				`Damage taken peaks at ${Math.round(damage[peakIndex]).toLocaleString()} at ${formatSeconds((peakIndex * pointInterval) / 1000)}.`
			);
		}
		parts.push(`${plural(deathEvents.length, 'death')} in this pull.`);
		return parts.join(' ');
	});
</script>

{#if bossAbilityGroups.length > 0}
	<div class="filters text-center">
		<h3 class="text-xl font-semibold">
			{currentBoss ? `${currentBoss.name} abilities` : 'Boss abilities'}
		</h3>
		<div class="flex flex-wrap items-center justify-center gap-4">
			{#each bossAbilityGroups as abilityGroup (abilityGroup.key)}
				<div class="flex items-center space-x-2">
					<Checkbox
						checked={bossAbilityFilters[abilityGroup.key] ?? false}
						aria-label={`Show ${abilityGroup.name} on the chart`}
						onCheckedChange={(checked: boolean) => {
							bossAbilityFilters = {
								...bossAbilityFilters,
								[abilityGroup.key]: checked
							};
						}}
					/>
					<img
						src={abilityGroup.iconUrl || `${base}/icons/${abilityGroup.primaryId}.webp`}
						alt=""
						width="26"
						height="26"
						class="object-contain"
					/>
					<a
						href={'https://www.wowhead.com/spell=' + abilityGroup.primaryId}
						target="_blank"
						rel="noopener noreferrer"
						class="underline hover:text-[hsl(var(--link))]"
					>
						{abilityGroup.name}
					</a>
				</div>
			{/each}
		</div>
	</div>
{/if}

<div
	class="relative container mx-auto flex h-[32rem] w-full items-center justify-center p-4 xl:h-[40rem] 2xl:h-[50rem]"
>
	{#if zoomStatus !== 'failed'}
		<div class="zoom-controls">
			<button
				class="zoom-btn"
				onclick={() => chartZoom.zoomOut(chartInstance)}
				disabled={zoomStatus !== 'ready'}
				title="Zoom out"
				aria-label="Zoom out">−</button
			>
			<span class="zoom-label">{zoomLabel}</span>
			<button
				class="zoom-btn"
				onclick={() => chartZoom.zoomIn(chartInstance)}
				disabled={zoomStatus !== 'ready'}
				title="Zoom in"
				aria-label="Zoom in">+</button
			>
			<button
				class="zoom-btn zoom-reset"
				onclick={() => chartZoom.resetZoom(chartInstance)}
				disabled={zoomStatus !== 'ready'}
				title="Reset zoom"
				aria-label="Reset zoom">↺</button
			>
			<span class="sr-only" aria-live="polite">{zoomAnnouncement}</span>
		</div>
	{/if}
	<p id="damage-chart-summary-{encounterId}" class="sr-only">{chartSummary}</p>
	<Chart
		type="line"
		data={chartData}
		{options}
		plugins={chartPlugins}
		bind:chart={chartInstance}
		role="img"
		aria-label="Damage taken and healing done over time in this pull"
		aria-describedby="damage-chart-summary-{encounterId}"
	/>
</div>

<style>
	.zoom-controls {
		position: absolute;
		top: clamp(0.5rem, 5%, 2.5rem);
		right: clamp(1rem, 5%, 2.5rem);
		z-index: 10;
		display: flex;
		align-items: center;
		gap: 0.25rem;
		pointer-events: auto;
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
