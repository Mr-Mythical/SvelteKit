<script lang="ts">
	import { RaidDifficulty, type ChartDifficulty } from '$lib/raidDifficulty';
	import { loadDeathHotspots, type DeathHotspotRow } from '$lib/raid/chartDataCache';
	import { buildHotspotWindows } from '$lib/raid/hotspots';
	import { plural } from '$lib/ui/plural';

	interface Props {
		bossId: number;
		difficulty?: ChartDifficulty | number;
	}

	let { bossId, difficulty = 'heroic' }: Props = $props();
	let difficultyId = $derived(RaidDifficulty.resolve(difficulty).id);

	let rows: DeathHotspotRow[] = $state([]);
	let loading = $state(true);
	let error: string | null = $state(null);
	// Only read and written inside the effect below; it needs no reactivity.
	let lastFetchedKey: string | null = null;

	let activeFetchId = 0;

	async function fetchHotspots(id: number, diff: number) {
		const fetchId = ++activeFetchId;
		loading = true;
		error = null;
		rows = [];
		try {
			// Shared with the boss chart above, which asks for the same rows:
			// one request (or the cached copy) serves both.
			const data = await loadDeathHotspots(id, diff);
			if (fetchId !== activeFetchId) return;
			rows = data;
		} catch (err) {
			console.warn('death hotspots fetch failed', err);
			// A late failure for a boss the visitor has already left must not
			// put an error over the current boss's list.
			if (fetchId === activeFetchId) {
				error = 'Failed to load death hotspots.';
			}
		} finally {
			if (fetchId === activeFetchId) loading = false;
		}
	}

	$effect(() => {
		const key = `${bossId}:${difficultyId}`;
		if (key !== lastFetchedKey) {
			lastFetchedKey = key;
			void fetchHotspots(bossId, difficultyId);
		}
	});

	function fmtTime(seconds: number) {
		const m = Math.floor(seconds / 60);
		const s = seconds % 60;
		return `${m}:${s.toString().padStart(2, '0')}`;
	}

	function fmtWindow(startSeconds: number, endSeconds: number) {
		return `${fmtTime(startSeconds)}-${fmtTime(endSeconds)}`;
	}

	let topWindows = $derived(buildHotspotWindows(rows));

	let maxDeathCount = $derived(
		topWindows.reduce((max, hotspotWindow) => Math.max(max, hotspotWindow.death_count), 0) || 1
	);

	let totalDeaths = $derived(rows.reduce((sum, r) => sum + r.death_count, 0));
	let totalKills = $derived(rows.reduce((max, r) => Math.max(max, r.sample_count), 0));
</script>

<section class="hotspots">
	<header class="hotspots-head">
		<div>
			<h2>Death hotspots</h2>
			<p class="sub">The worst five-second death windows across logged kills.</p>
		</div>
		{#if !loading && !error && totalKills > 0}
			<div class="meta">
				<span class="meta-num">{totalDeaths.toLocaleString()}</span>
				<span class="meta-label"
					>{totalDeaths === 1 ? 'death' : 'deaths'} · {plural(totalKills, 'kill')}</span
				>
			</div>
		{/if}
	</header>

	{#if loading}
		<p class="state">Loading death data…</p>
	{:else if error}
		<p class="state error">{error}</p>
	{:else if topWindows.length === 0}
		<p class="state">No death data recorded for this encounter yet.</p>
	{:else}
		<ol class="moments">
			{#each topWindows as hotspotWindow, i (`${hotspotWindow.start_seconds}-${hotspotWindow.end_seconds}`)}
				{@const widthPct = (hotspotWindow.death_count / maxDeathCount) * 100}
				{@const deathsPerKill = hotspotWindow.sample_count
					? hotspotWindow.death_count / hotspotWindow.sample_count
					: 0}
				<li class="moment">
					<span class="rank">#{i + 1}</span>
					<span class="time"
						>{fmtWindow(hotspotWindow.start_seconds, hotspotWindow.end_seconds)}</span
					>
					<div class="bar-track" aria-hidden="true">
						<span class="bar-fill" style="width: {widthPct}%"></span>
					</div>
					<span class="deaths">{hotspotWindow.death_count.toLocaleString()}</span>
					<span class="rate">{deathsPerKill.toFixed(2)}/kill</span>
				</li>
			{/each}
		</ol>
		<p class="legend">
			<span class="legend-key">Bar</span> length = total deaths recorded ·
			<span class="legend-key">/kill</span> = average deaths in that five-second window per logged kill.
		</p>
	{/if}
</section>

<style>
	.hotspots {
		margin-top: 2rem;
	}

	.hotspots-head {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 1rem;
		margin-bottom: 0.875rem;
		padding-bottom: 0.625rem;
		border-bottom: 1px solid hsl(var(--border));
	}

	.hotspots-head h2 {
		margin: 0;
		font-size: 1.125rem;
		font-weight: 600;
		letter-spacing: -0.01em;
	}

	.sub {
		margin: 0.125rem 0 0;
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}

	.meta {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		text-align: right;
	}

	.meta-num {
		font-size: 1.125rem;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		color: oklch(0.7 0.18 25);
	}

	.meta-label {
		font-size: 0.6875rem;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: hsl(var(--muted-foreground));
	}

	.state {
		margin: 0.75rem 0;
		font-size: 0.875rem;
		color: hsl(var(--muted-foreground));
	}

	.state.error {
		color: oklch(0.65 0.18 25);
	}

	.moments {
		list-style: none;
		padding: 0;
		margin: 0;
		display: grid;
		gap: 0.5rem;
	}

	.moment {
		display: grid;
		grid-template-columns: 2.25rem 5.75rem minmax(0, 1fr) 4rem 3.5rem;
		align-items: center;
		gap: 0.75rem;
		padding: 0.5rem 0.75rem;
		border: 1px solid hsl(var(--border));
		border-radius: 0.5rem;
		background: hsl(var(--card));
		font-size: 0.875rem;
	}

	.rank {
		font-variant-numeric: tabular-nums;
		font-size: 0.75rem;
		color: hsl(var(--muted-foreground));
		font-weight: 600;
	}

	.time {
		font-variant-numeric: tabular-nums;
		font-weight: 600;
		color: hsl(var(--foreground));
	}

	.bar-track {
		position: relative;
		width: 100%;
		height: 0.5rem;
		border-radius: 999px;
		background: hsl(var(--muted) / 0.5);
		overflow: hidden;
	}

	.bar-fill {
		position: absolute;
		left: 0;
		top: 0;
		bottom: 0;
		background: linear-gradient(90deg, oklch(0.7 0.16 25 / 0.85), oklch(0.65 0.2 18 / 0.95));
		border-radius: inherit;
	}

	.deaths {
		text-align: right;
		font-variant-numeric: tabular-nums;
		font-weight: 600;
	}

	.rate {
		text-align: right;
		font-variant-numeric: tabular-nums;
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}

	.legend {
		margin: 0.875rem 0 0;
		font-size: 0.75rem;
		color: hsl(var(--muted-foreground));
	}

	.legend-key {
		font-weight: 600;
		color: hsl(var(--foreground));
	}

	@media (max-width: 640px) {
		.moment {
			grid-template-columns: 2rem 5rem minmax(0, 1fr) 3rem 2.75rem;
			gap: 0.5rem;
			padding: 0.5rem;
			font-size: 0.8125rem;
		}

		.hotspots-head {
			flex-direction: column;
			align-items: flex-start;
			gap: 0.5rem;
		}

		.meta {
			align-items: flex-start;
			text-align: left;
		}
	}
</style>
