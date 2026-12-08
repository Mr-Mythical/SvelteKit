<script lang="ts">
	/**
	 * A gradient at the size of a table cell: Raider.IO's score colours with
	 * the parts a player's characters light. A picture only: what links it says
	 * what it shows.
	 *
	 * The colours come from `--gradient-scale`, which the page sets once (see
	 * barGradient), so a long list of bars does not repeat them. It sits on its
	 * own dark chip, because the colours are made for a dark background.
	 */
	import { unlitParts } from '$lib/calculations/gradientView';

	interface Props {
		/** Lit parts of the bar, lowest first. */
		parts: readonly [number, number][];
	}

	let { parts }: Props = $props();

	const unlit = $derived(unlitParts(parts));
	const at = (place: number) => `${(place * 100).toFixed(2)}%`;
</script>

<span class="mini" aria-hidden="true">
	<span class="bar">
		{#each unlit as [from, to], i (i)}
			<span class="off" style:left={at(from)} style:width={at(to - from)}></span>
		{/each}
	</span>
</span>

<style>
	.mini {
		display: inline-block;
		width: var(--gradient-mini-width, 96px);
		padding: 3px;
		border-radius: 5px;
		background: hsl(0 60% 3%);
		vertical-align: middle;
	}

	.bar {
		position: relative;
		display: block;
		height: var(--gradient-mini-height, 10px);
		border-radius: 3px;
		overflow: hidden;
		background-image: var(--gradient-scale);
		background-repeat: no-repeat;
	}

	/* What is not lit stays faintly visible under a dark veil. */
	.off {
		position: absolute;
		top: 0;
		bottom: 0;
		background: hsl(0 60% 3% / 0.86);
	}
</style>
