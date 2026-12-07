<script lang="ts">
	/**
	 * Next weekly reset in every region. The server renders the reset times in
	 * UTC; the countdowns start once the page is in the browser, and the page
	 * reloads its data when the chosen region resets.
	 */
	import { onMount } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { countdownText } from '$lib/calculations/mythicWeek';
	import type { TitleRegion } from '$lib/calculations/titleCutoff';

	interface Props {
		resets: { region: TitleRegion; at: string }[];
		selected: TitleRegion;
	}

	let { resets, selected }: Props = $props();

	let now = $state<number | null>(null);
	let reloadedFor = '';

	onMount(() => {
		now = Date.now();
		const timer = setInterval(() => (now = Date.now()), 30_000);
		return () => clearInterval(timer);
	});

	$effect(() => {
		const mine = resets.find((r) => r.region === selected);
		if (now === null || !mine || now < Date.parse(mine.at) || reloadedFor === mine.at) return;
		reloadedFor = mine.at;
		void invalidateAll();
	});

	const utc = (iso: string) =>
		`${new Date(iso).toLocaleString('en-US', {
			weekday: 'short',
			hour: '2-digit',
			minute: '2-digit',
			hourCycle: 'h23',
			timeZone: 'UTC'
		})} UTC`;
</script>

<ul class="resets" aria-label="Next weekly reset by region">
	{#each resets as reset (reset.region)}
		{@const left = now === null ? null : Date.parse(reset.at) - now}
		<li class="reset" class:current={reset.region === selected}>
			<span class="region">{reset.region.toUpperCase()}</span>
			<span class="when">
				{#if left === null}
					{utc(reset.at)}
				{:else}
					<time datetime={reset.at} title={utc(reset.at)}
						>{left > 0 ? `in ${countdownText(left)}` : 'resetting now'}</time
					>
				{/if}
			</span>
		</li>
	{/each}
</ul>

<style>
	.resets {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 6px 16px;
		font-family: var(--font-body);
		font-size: 0.875rem;
	}

	.reset {
		display: inline-flex;
		align-items: baseline;
		gap: 6px;
		color: hsl(var(--muted-foreground));
	}

	.region {
		font-size: 0.75rem;
		font-weight: 600;
		letter-spacing: 0.06em;
	}

	.when {
		font-variant-numeric: tabular-nums;
	}

	.current .region,
	.current .when {
		color: hsl(var(--foreground));
		font-weight: 600;
	}
</style>
