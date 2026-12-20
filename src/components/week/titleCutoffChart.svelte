<script lang="ts">
	/**
	 * The season title cutoff (top 0.1%) by day, with the projection as a dashed
	 * line. Drawn in pixels at the figure's width so text stays readable on
	 * phones. Pointer (a tap on a phone) and arrow keys read any day; the table
	 * below repeats the numbers week by week.
	 */
	import type { CutoffPoint } from '$lib/calculations/titleCutoff';
	import { longDate, monthName, shortDate } from '$lib/ui/dates';

	interface Props {
		history: CutoffPoint[];
		projection?: { at: string; score: number } | null;
		/** Names the chart for screen readers, e.g. "Title cutoff in the US". */
		label: string;
	}

	let { history, projection = null, label }: Props = $props();

	interface Point {
		at: number;
		score: number;
		players: number | null;
		projected: boolean;
	}

	const H = 240;
	const PAD = { top: 24, right: 76, bottom: 30, left: 48 };
	const DAY = 24 * 60 * 60 * 1000;

	let width = $state(720);
	let active = $state<number | null>(null);

	const points = $derived<Point[]>([
		...history.map((p) => ({ ...p, projected: false })),
		...(projection
			? [{ at: Date.parse(projection.at), score: projection.score, players: null, projected: true }]
			: [])
	]);
	const actual = $derived(points.filter((p) => !p.projected));
	const last = $derived(actual.at(-1) ?? null);
	const end = $derived(points.at(-1) ?? null);

	const plot = $derived({
		left: PAD.left,
		right: Math.max(PAD.left + 80, width - PAD.right),
		top: PAD.top,
		bottom: H - PAD.bottom
	});

	const domain = $derived.by(() => {
		// Math.min of nothing is Infinity, which would break every position below.
		if (points.length === 0) return { start: 0, stop: DAY };
		const times = points.map((p) => p.at);
		const start = Math.min(...times);
		const stop = Math.max(...times);
		return { start, stop: stop > start ? stop : start + DAY };
	});

	/** Clean steps so the axis reads 3,000 / 3,500 / 4,000, never 3,137. */
	const scale = $derived.by(() => {
		// With no points the tick loop below would run from Infinity forever.
		if (points.length === 0) return { min: 0, max: 1, ticks: [] as number[] };
		const scores = points.map((p) => p.score);
		const low = Math.min(...scores);
		const high = Math.max(...scores);
		const steps = [10, 25, 50, 100, 250, 500, 1000];
		const step = steps.find((s) => (high - low) / s <= 4) ?? 1000;
		const min = Math.floor(low / step) * step;
		const max = Math.max(min + step, Math.ceil(high / step) * step);
		const ticks: number[] = [];
		for (let v = min; v <= max + 1e-9; v += step) ticks.push(v);
		return { min, max, ticks };
	});

	function x(at: number): number {
		const { start, stop } = domain;
		return plot.left + ((at - start) / (stop - start)) * (plot.right - plot.left);
	}

	function y(score: number): number {
		const { min, max } = scale;
		return plot.bottom - ((score - min) / (max - min || 1)) * (plot.bottom - plot.top);
	}

	const line = $derived(
		actual
			.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.at).toFixed(1)},${y(p.score).toFixed(1)}`)
			.join('')
	);

	const scoreText = (score: number) =>
		score.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 1 });

	/** Month starts across the season; weeks when it spans less than two months. */
	const xTicks = $derived.by(() => {
		const { start, stop } = domain;
		const months: { at: number; text: string }[] = [];
		const d = new Date(start);
		let cursor = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
		while (cursor <= stop) {
			months.push({
				at: cursor,
				text: monthName(cursor)
			});
			const c = new Date(cursor);
			cursor = Date.UTC(c.getUTCFullYear(), c.getUTCMonth() + 1, 1);
		}
		const ticks =
			months.length >= 2
				? months
				: Array.from({ length: Math.floor((stop - start) / (7 * DAY)) + 1 }, (_, i) => {
						const at = start + i * 7 * DAY;
						return { at, text: shortDate(at) };
					});
		// Drop labels that would crowd the one before.
		const kept: { at: number; text: string }[] = [];
		for (const tick of ticks) {
			const prev = kept.at(-1);
			if (!prev || x(tick.at) - x(prev.at) >= 48) kept.push(tick);
		}
		return kept;
	});

	const summary = $derived.by(() => {
		const first = actual[0];
		if (!first || !last) return label;
		const parts = [
			`${label}: ${scoreText(first.score)} on ${shortDate(first.at)}`,
			`${scoreText(last.score)} on ${shortDate(last.at)}`
		];
		if (projection) {
			parts.push(
				`projected ${scoreText(projection.score)} by ${shortDate(Date.parse(projection.at))}`
			);
		}
		return parts.join(', ');
	});

	function nearest(px: number): number {
		let best = 0;
		let bestDistance = Infinity;
		points.forEach((p, i) => {
			const distance = Math.abs(x(p.at) - px);
			if (distance < bestDistance) {
				best = i;
				bestDistance = distance;
			}
		});
		return best;
	}

	/** Reads the day under the pointer. */
	function pick(event: PointerEvent) {
		if (points.length === 0) return;
		const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
		if (box.width <= 0) return;
		active = nearest(((event.clientX - box.left) / box.width) * width);
	}

	/**
	 * A mouse leaving the chart clears the reading. A finger lifting also sends
	 * pointerleave, but then the tapped day should stay until blur or Escape.
	 */
	function onPointerLeave(event: PointerEvent) {
		if (event.pointerType !== 'touch') active = null;
	}

	function onKeydown(event: KeyboardEvent) {
		if (points.length === 0) return;
		const lastIndex = points.length - 1;
		const current = active ?? lastIndex;
		const moves: Record<string, number> = {
			ArrowLeft: Math.max(0, current - 1),
			ArrowRight: Math.min(lastIndex, current + 1),
			Home: 0,
			End: lastIndex
		};
		if (event.key in moves) {
			event.preventDefault();
			active = moves[event.key];
		} else if (event.key === 'Escape') {
			active = null;
		}
	}

	const hovered = $derived(active === null ? null : (points[active] ?? null));
	/** What a screen reader hears as the arrow keys move along the line. */
	const valueText = $derived.by(() => {
		const point = hovered ?? end;
		if (!point) return '';
		const detail = point.projected
			? 'projected'
			: point.players
				? `${point.players.toLocaleString('en-US')} players`
				: '';
		return [`${longDate(point.at)}: ${scoreText(point.score)}`, detail].filter(Boolean).join(', ');
	});
	const summaryId = $props.id();
	const tip = $derived.by(() => {
		if (!hovered) return null;
		const px = x(hovered.at);
		return { px, py: y(hovered.score), flip: px > width / 2 };
	});

	/** The projection first, then one row a week, newest first. */
	const rows = $derived.by(() => {
		const weekly: Point[] = [];
		for (let i = actual.length - 1; i >= 0; i -= 7) weekly.push(actual[i]);
		return projection ? [points[points.length - 1], ...weekly] : weekly;
	});
</script>

<figure class="chart" bind:clientWidth={width}>
	{#if points.length === 0}
		<p class="empty">{label}: no numbers yet.</p>
	{:else}
		<p class="sr-only" id={`${summaryId}-summary`}>{summary}</p>
		<div
			class="plot"
			role="slider"
			tabindex="0"
			aria-label={label}
			aria-describedby={`${summaryId}-summary`}
			aria-valuemin={0}
			aria-valuemax={Math.max(0, points.length - 1)}
			aria-valuenow={active ?? Math.max(0, points.length - 1)}
			aria-valuetext={valueText}
			onpointerdown={pick}
			onpointermove={pick}
			onpointerleave={onPointerLeave}
			onkeydown={onKeydown}
			onfocus={() => (active = active ?? points.length - 1)}
			onblur={() => (active = null)}
		>
			<svg viewBox={`0 0 ${width} ${H}`} {width} height={H} aria-hidden="true">
				{#each scale.ticks as tick (tick)}
					<line class="grid" x1={plot.left} x2={plot.right} y1={y(tick)} y2={y(tick)} />
					<text class="axis" x={plot.left - 8} y={y(tick) + 4} text-anchor="end">
						{tick.toLocaleString('en-US')}
					</text>
				{/each}
				{#each xTicks as tick (tick.at)}
					<text class="axis" x={x(tick.at)} y={H - 8} text-anchor="middle">{tick.text}</text>
				{/each}

				<path class="line" d={line} />
				{#if last && end && end.projected}
					<line
						class="projection"
						x1={x(last.at)}
						y1={y(last.score)}
						x2={x(end.at)}
						y2={y(end.score)}
					/>
					<circle class="dot dot-open" cx={x(end.at)} cy={y(end.score)} r="4" />
					<text class="value" x={x(end.at) + 10} y={y(end.score) - 2}>{scoreText(end.score)}</text>
					<text class="axis" x={x(end.at) + 10} y={y(end.score) + 13}>projected</text>
				{/if}
				{#if last}
					<circle class="dot" cx={x(last.at)} cy={y(last.score)} r="4.5" />
					{#if end?.projected}
						<text class="value" x={x(last.at) - 8} y={y(last.score) - 12} text-anchor="end">
							{scoreText(last.score)}
						</text>
					{:else}
						<text class="value" x={x(last.at) + 10} y={y(last.score) + 4}>
							{scoreText(last.score)}
						</text>
					{/if}
				{/if}

				{#if hovered && tip}
					<line class="crosshair" x1={tip.px} x2={tip.px} y1={plot.top - 8} y2={plot.bottom} />
					<circle
						class={hovered.projected ? 'dot dot-open' : 'dot'}
						cx={tip.px}
						cy={tip.py}
						r="4.5"
					/>
				{/if}
			</svg>
		</div>

		{#if hovered && tip}
			<div
				class="tip"
				class:flip={tip.flip}
				style={`left: ${tip.px}px; top: ${Math.max(0, tip.py - 28)}px;`}
				aria-hidden="true"
			>
				<strong>{scoreText(hovered.score)}</strong>
				<span>
					{longDate(hovered.at)}{hovered.projected
						? ' · projected'
						: hovered.players
							? ` · ${hovered.players.toLocaleString('en-US')} players`
							: ''}
				</span>
			</div>
		{/if}

		<details class="table-view">
			<summary>Show the numbers</summary>
			<table>
				<thead>
					<tr><th scope="col">Date</th><th scope="col">Cutoff</th><th scope="col">Players</th></tr>
				</thead>
				<tbody>
					{#each rows as row (row.at)}
						<tr>
							<td>{longDate(row.at)}{row.projected ? ' (projected)' : ''}</td>
							<td>{scoreText(row.score)}</td>
							<td>{row.players === null ? '' : row.players.toLocaleString('en-US')}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</details>
	{/if}
</figure>

<style>
	.chart {
		position: relative;
		margin: 0;
		width: 100%;
		min-width: 0;
	}

	.plot {
		touch-action: pan-y;
		border-radius: 6px;
	}

	.plot:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 4px;
	}

	svg {
		display: block;
		max-width: 100%;
		height: auto;
		overflow: visible;
	}

	.empty {
		margin: 0;
		font-family: var(--font-body);
		font-size: 0.875rem;
		color: hsl(var(--muted-foreground));
	}

	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		padding: 0;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
		border: 0;
	}

	.grid {
		stroke: hsl(var(--border));
		stroke-width: 1;
	}

	.line {
		fill: none;
		stroke: hsl(var(--link));
		stroke-width: 2;
		stroke-linejoin: round;
		stroke-linecap: round;
	}

	.projection {
		stroke: hsl(var(--link));
		stroke-width: 2;
		stroke-dasharray: 4 5;
		stroke-linecap: round;
	}

	.dot {
		fill: hsl(var(--link));
		stroke: hsl(var(--background));
		stroke-width: 2;
	}

	.dot-open {
		fill: hsl(var(--background));
		stroke: hsl(var(--link));
	}

	.crosshair {
		stroke: hsl(var(--muted-foreground));
		stroke-width: 1;
	}

	.axis {
		font-family: var(--font-body);
		font-size: 12px;
		fill: hsl(var(--muted-foreground));
		font-variant-numeric: tabular-nums;
	}

	.value {
		font-family: var(--font-body);
		font-size: 13px;
		font-weight: 600;
		fill: hsl(var(--foreground));
		font-variant-numeric: tabular-nums;
	}

	.tip {
		position: absolute;
		transform: translate(12px, -50%);
		display: flex;
		flex-direction: column;
		gap: 1px;
		padding: 6px 10px;
		border: 1px solid hsl(var(--border));
		border-radius: 6px;
		background: hsl(var(--popover, var(--card)));
		box-shadow: 0 4px 14px hsl(0 0% 0% / 0.12);
		font-family: var(--font-body);
		font-size: 0.8125rem;
		white-space: nowrap;
		pointer-events: none;
	}

	.tip.flip {
		transform: translate(calc(-100% - 12px), -50%);
	}

	.tip strong {
		font-size: 0.9375rem;
		color: hsl(var(--foreground));
	}

	.tip span {
		color: hsl(var(--muted-foreground));
	}

	.table-view {
		margin-top: 8px;
		font-family: var(--font-body);
		font-size: 0.875rem;
	}

	.table-view summary {
		width: fit-content;
		cursor: pointer;
		color: hsl(var(--link));
		font-weight: 600;
	}

	.table-view table {
		margin-top: 8px;
		border-collapse: collapse;
		font-variant-numeric: tabular-nums;
	}

	.table-view th,
	.table-view td {
		padding: 4px 16px 4px 0;
		text-align: left;
		border-bottom: 1px solid hsl(var(--border));
	}

	.table-view th {
		font-weight: 600;
		color: hsl(var(--muted-foreground));
	}
</style>
