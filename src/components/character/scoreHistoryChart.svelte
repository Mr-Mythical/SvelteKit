<script lang="ts">
	/**
	 * Weekly Mythic+ score as a small line chart (plain SVG, renders on the
	 * server). Each point is the last score recorded in that week.
	 */
	import { shortDate } from '$lib/ui/dates';

	interface Props {
		weeks: { weekStart: string; score: number }[];
		/** Optional target drawn as a dashed line, e.g. the next milestone. */
		target?: number | null;
	}

	let { weeks, target = null }: Props = $props();

	const W = 640;
	const H = 180;
	const PAD = { top: 16, right: 16, bottom: 28, left: 48 };

	const points = $derived(weeks.slice(-16));
	const range = $derived.by(() => {
		const values = points.map((p) => p.score);
		if (target !== null) values.push(target);
		let min = Math.min(...values);
		let max = Math.max(...values);
		if (max - min < 50) {
			min -= 25;
			max += 25;
		}
		const pad = (max - min) * 0.08;
		return { min: Math.max(0, min - pad), max: max + pad };
	});

	/**
	 * Where each point sits across the chart, from 0 to 1. Points are placed by
	 * date, so a gap of several weeks with no runs shows as a gap rather than
	 * as one step. Falls back to even spacing if a date does not parse.
	 */
	const positions = $derived.by(() => {
		if (points.length <= 1) return points.map(() => 0);
		const times = points.map((p) => Date.parse(p.weekStart));
		const first = times[0];
		const span = times[times.length - 1] - first;
		if (times.some((t) => !Number.isFinite(t)) || !(span > 0)) {
			return points.map((_, i) => i / (points.length - 1));
		}
		return times.map((t) => (t - first) / span);
	});

	function x(i: number): number {
		return PAD.left + (positions[i] ?? 0) * (W - PAD.left - PAD.right);
	}

	function y(score: number): number {
		const { min, max } = range;
		return PAD.top + (1 - (score - min) / (max - min || 1)) * (H - PAD.top - PAD.bottom);
	}

	const path = $derived(
		points
			.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.score).toFixed(1)}`)
			.join(' ')
	);
	const ticks = $derived.by(() => {
		const { min, max } = range;
		return [min, (min + max) / 2, max].map((v) => Math.round(v / 10) * 10);
	});

	// en-GB in UTC ('2 Dec'), so the server render and the browser agree.
	const label = shortDate;

	const summary = $derived(
		points.length > 0
			? `Score by week: ${points.map((p) => `${label(p.weekStart)} ${p.score.toFixed(0)}`).join(', ')}`
			: ''
	);
</script>

<figure class="chart">
	<svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary}>
		{#each ticks as tick (tick)}
			<line class="grid" x1={PAD.left} x2={W - PAD.right} y1={y(tick)} y2={y(tick)} />
			<text class="axis" x={PAD.left - 8} y={y(tick) + 4} text-anchor="end">{tick}</text>
		{/each}
		{#if target !== null}
			<line class="target" x1={PAD.left} x2={W - PAD.right} y1={y(target)} y2={y(target)} />
			<text class="axis target-label" x={W - PAD.right} y={y(target) - 6} text-anchor="end">
				{target}
			</text>
		{/if}
		<path class="line" d={path} />
		{#each points as point, i (point.weekStart)}
			<circle class="dot" cx={x(i)} cy={y(point.score)} r="3.5" />
		{/each}
		{#each points as point, i (point.weekStart)}
			{#if i === 0 || i === points.length - 1 || points.length <= 6}
				<text
					class="axis"
					x={x(i)}
					y={H - 8}
					text-anchor={i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'}
				>
					{label(point.weekStart)}
				</text>
			{/if}
		{/each}
	</svg>
</figure>

<style>
	.chart {
		margin: 0;
		max-width: 720px;
	}

	svg {
		display: block;
		width: 100%;
		height: auto;
		overflow: visible;
	}

	.grid {
		stroke: hsl(var(--border));
		stroke-width: 1;
	}

	.target {
		stroke: hsl(var(--muted-foreground));
		stroke-width: 1;
		stroke-dasharray: 4 4;
	}

	.line {
		fill: none;
		stroke: hsl(var(--link));
		stroke-width: 2.5;
		stroke-linejoin: round;
		vector-effect: non-scaling-stroke;
	}

	.dot {
		fill: hsl(var(--link));
	}

	.axis {
		font-family: var(--font-body);
		font-size: 12px;
		fill: hsl(var(--muted-foreground));
		font-variant-numeric: tabular-nums;
	}
</style>
