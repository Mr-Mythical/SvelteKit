<script lang="ts">
	/**
	 * Draws its content in Raider.IO's colour for a Mythic+ score: the colour
	 * itself on dark pages, a darker shade of the same hue on light ones.
	 * Without a score, or while the colours are not available, the content
	 * keeps the colour of the text around it.
	 */
	import type { Snippet } from 'svelte';
	import { scoreColorStyle } from '$lib/calculations/scoreColor';
	import { currentScoreTiers } from '$lib/ui/scoreTiers.svelte';

	interface Props {
		/** The score that sets the colour. The content is usually that score, formatted. */
		score: number | null | undefined;
		children: Snippet;
	}

	let { score, children }: Props = $props();

	const style = $derived(scoreColorStyle(currentScoreTiers(), score));
</script>

{#if style}<span class="score-color" {style}>
		{@render children()}
	</span>{:else}{@render children()}{/if}

<style>
	.score-color {
		color: var(--score-light);
	}

	:global(.dark) .score-color {
		color: var(--score);
	}
</style>
