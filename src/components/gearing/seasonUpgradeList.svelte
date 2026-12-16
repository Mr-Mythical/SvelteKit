<script lang="ts">
	import type { LoadoutSlotRow } from '$lib/gearing/loadout';
	import ItemLink from './itemLink.svelte';

	interface Props {
		/** The slots the best season loadout changes (rows with isUpgrade set). */
		rows: LoadoutSlotRow[];
	}

	let { rows }: Props = $props();
</script>

<ul class="result-list">
	{#each rows as row (row.slotId)}
		<li>
			<span class="result-slot">{row.slotLabel}</span>
			{#if row.chosen}
				<span class="result-name">
					<ItemLink piece={row.chosen} fallback={String(row.chosen.itemId ?? '—')} />
				</span>
				<span class="result-vs">
					{row.chosen.sourceLabel || 'Season'} · vs
					{#if row.equipped}
						<ItemLink piece={row.equipped} fallback="empty" />
					{:else}
						empty
					{/if}
				</span>
			{:else}
				<!-- No pick for this slot: the best loadout takes the worn piece off, which
				     happens when a two-handed weapon wins and the off-hand has to go. -->
				<span class="result-name">Remove (the two-hander uses both hands)</span>
				<span class="result-vs">
					was
					{#if row.equipped}
						<ItemLink piece={row.equipped} fallback="empty" />
					{:else}
						empty
					{/if}
				</span>
			{/if}
		</li>
	{/each}
</ul>

<style>
	/* Matches the result lists on the gearing page, which keeps its own copy for
	   the equipped-gear list. */
	.result-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.result-list li {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: 2px 12px;
		padding-bottom: 10px;
		border-bottom: 1px solid hsl(var(--border));
		font-family: var(--font-body);
		font-size: 0.875rem;
	}

	.result-list li:last-child {
		border-bottom: none;
		padding-bottom: 0;
	}

	.result-slot {
		grid-column: 1;
		color: hsl(var(--muted-foreground));
		font-size: 0.75rem;
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}

	.result-name {
		grid-column: 2;
		color: hsl(var(--foreground));
	}

	.result-vs {
		grid-column: 2;
		color: hsl(var(--muted-foreground));
		font-size: 0.8125rem;
	}
</style>
