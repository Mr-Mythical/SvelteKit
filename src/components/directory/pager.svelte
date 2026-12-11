<script lang="ts">
	import { directoryPagePath } from '$lib/directory';

	interface Props {
		/** The list's first page, e.g. /character/top. */
		base: string;
		page: number;
		pages: number;
		/** What the pages hold, for the navigation's name: "Top characters". */
		label: string;
	}

	let { base, page, pages, label }: Props = $props();

	const numbers = $derived(Array.from({ length: pages }, (_, i) => i + 1));
</script>

{#if pages > 1}
	<nav class="pager" aria-label={`${label}, pages`}>
		<div class="steps">
			{#if page > 1}
				<a class="step" href={directoryPagePath(base, page - 1)} rel="prev">Previous</a>
			{/if}
			{#if page < pages}
				<a class="step" href={directoryPagePath(base, page + 1)} rel="next">Next</a>
			{/if}
		</div>
		<!-- Every page is linked from every page, so none is more than one step away. -->
		<ol class="numbers">
			{#each numbers as n (n)}
				<li>
					<a
						class={['number', n === page && 'number--current']}
						href={directoryPagePath(base, n)}
						aria-current={n === page ? 'page' : undefined}
						aria-label={`Page ${n}`}
					>
						{n}
					</a>
				</li>
			{/each}
		</ol>
	</nav>
{/if}

<style>
	.pager {
		margin-top: 28px;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.steps {
		display: flex;
		gap: 8px;
	}

	.step {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 8px 16px;
		border: 1px solid hsl(var(--border));
		border-radius: 6px;
		font-size: 0.875rem;
		font-weight: 600;
		text-decoration: none;
	}

	.numbers {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.number {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 36px;
		min-height: 36px;
		padding: 0 6px;
		border-radius: 6px;
		font-size: 0.875rem;
		font-variant-numeric: tabular-nums;
		color: hsl(var(--muted-foreground));
		text-decoration: none;
	}

	.number--current {
		background: hsl(var(--foreground));
		color: hsl(var(--background));
		font-weight: 600;
	}

	.step:hover {
		border-color: hsl(var(--foreground));
	}

	.number:hover:not(.number--current) {
		color: hsl(var(--foreground));
		background: hsl(var(--muted));
	}

	.step:focus-visible,
	.number:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}
</style>
