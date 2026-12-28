<script lang="ts">
	/**
	 * The gradient: Raider.IO's score colours with the parts a set of
	 * characters lights. Drawn on a dark panel in both themes, because the
	 * colours are made for a dark background. One mark above the bar for each
	 * character, at its own colour.
	 */
	import { barGradient, type GradientBar } from '$lib/calculations/gradient';
	import { axisMarks, unlitParts, type GradientView } from '$lib/calculations/gradientView';

	interface Props {
		bar: GradientBar;
		view: GradientView;
		/** A name for each mark, by position in the list of scores. */
		names?: readonly (string | null | undefined)[];
		/** Read out in place of the picture. */
		label: string;
	}

	let { bar, view, names = [], label }: Props = $props();

	const scale = $derived(barGradient(bar));
	const unlit = $derived(unlitParts(view.parts));
	const axis = $derived(axisMarks(bar));

	const at = (place: number) => `${(place * 100).toFixed(3)}%`;
	const whole = (n: number) => Math.round(n).toLocaleString('en-US');

	function markTitle(index: number): string {
		const score = view.characters[index]?.score;
		const name = names[index];
		if (score === undefined) return name ?? '';
		return name ? `${name}: ${whole(score)}` : whole(score);
	}
</script>

<div class="figure" role="img" aria-label={label}>
	<div class="marks">
		{#each view.marks as mark (mark.index)}
			<i style:left={at(mark.place)} title={markTitle(mark.index)}></i>
		{/each}
	</div>
	<div class="bar" style:background-image={scale}>
		{#each unlit as [from, to], i (i)}
			<span class="off" style:left={at(from)} style:width={at(to - from)}></span>
		{/each}
		{#each view.seams as seam, i (i)}
			<span class="seam" style:left={at(seam)}></span>
		{/each}
	</div>
	<div class="axis">
		{#each axis as mark (mark.score)}
			<span
				class:narrow={mark.narrow}
				class:first={mark.place === 0}
				class:last={mark.place === 1}
				style:left={at(mark.place)}
			>
				{whole(mark.score)}
			</span>
		{/each}
	</div>
</div>

<style>
	.figure {
		/* The site's dark surface, whatever the theme. */
		--panel: hsl(0 60% 3%);
		--panel-ink: hsl(24 100% 98%);
		--panel-soft: hsl(0 20% 70%);
		padding: 14px 16px 10px;
		border: 1px solid hsl(0 61% 12%);
		border-radius: 10px;
		background: var(--panel);
		color: var(--panel-ink);
	}

	.marks {
		position: relative;
		height: 9px;
	}

	.marks i {
		position: absolute;
		bottom: 2px;
		width: 2px;
		height: 7px;
		margin-left: -1px;
		border-radius: 1px;
		background: var(--panel-ink);
		opacity: 0.85;
	}

	.bar {
		position: relative;
		height: var(--gradient-bar-height, 40px);
		border-radius: 6px;
		overflow: hidden;
		background-repeat: no-repeat;
		box-shadow: inset 0 0 0 1px hsl(0 0% 100% / 0.07);
	}

	.off,
	.seam {
		position: absolute;
		top: 0;
		bottom: 0;
	}

	/* What is not lit yet stays faintly visible under a dark veil. */
	.off {
		background: hsl(0 60% 3% / 0.86);
		transition:
			left 240ms cubic-bezier(0.25, 1, 0.5, 1),
			width 240ms cubic-bezier(0.25, 1, 0.5, 1);
	}

	/* A thin break where one character's stretch ends and the next begins. */
	.seam {
		width: 2px;
		margin-left: -1px;
		background: var(--panel);
	}

	.axis {
		position: relative;
		height: 22px;
		margin-top: 6px;
		font-family: var(--font-body);
		font-size: 0.6875rem;
		font-variant-numeric: tabular-nums;
		color: var(--panel-soft);
	}

	.axis span {
		position: absolute;
		top: 6px;
		transform: translateX(-50%);
		white-space: nowrap;
	}

	.axis span::before {
		content: '';
		position: absolute;
		left: 50%;
		top: -6px;
		width: 1px;
		height: 4px;
		background: var(--panel-soft);
		opacity: 0.7;
	}

	.axis span.first {
		transform: none;
	}

	.axis span.first::before {
		left: 0;
	}

	.axis span.last {
		transform: translateX(-100%);
	}

	.axis span.last::before {
		left: auto;
		right: 0;
	}

	@media (max-width: 640px) {
		.figure {
			padding: 12px 12px 8px;
		}

		.axis span:not(.narrow) {
			display: none;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.off {
			transition: none;
		}
	}
</style>
