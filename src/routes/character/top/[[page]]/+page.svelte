<script lang="ts">
	import SEO from '../../../../components/seo.svelte';
	import Footer from '../../../../components/layout/footer.svelte';
	import Pager from '../../../../components/directory/pager.svelte';
	import { topCharactersSeo } from '$lib/data/seoCopy';
	import { directoryRange, TOP_CHARACTERS_PATH } from '$lib/directory';
	import { classColorVar } from '$lib/ui/classColors';
	import ScoreColor from '../../../../components/scoreColor.svelte';

	let { data } = $props();

	/**
	 * The ranks this page shows, from its first and last row: a character hidden
	 * since the list was built is left out, so a page can end before its full
	 * hundred.
	 */
	const range = $derived.by(() => {
		const first = data.characters[0];
		const last = data.characters[data.characters.length - 1];
		return first && last
			? { from: first.rank, to: last.rank }
			: directoryRange(data.page, data.total);
	});
	const seo = $derived(topCharactersSeo(data.page, range));
</script>

<SEO title={seo.title} description={seo.description} />

<main class="container mx-auto px-4 py-8">
	<header class="page-header">
		<p class="page-eyebrow">
			<a href="/character" class="crumb-link">Character lookup</a>
		</p>
		<h1 class="page-title">Top Mythic+ characters.</h1>
		<p class="page-lede">
			The highest Mythic+ scores from the leaderboards and guild rosters this site has read, across
			US, EU, KR and TW. Open a character for its next keys, gear to farm and raid progress.
		</p>
	</header>

	{#if data.characters.length > 0}
		<p class="range">
			Ranks {range.from.toLocaleString('en')} to {range.to.toLocaleString('en')} of
			{data.total.toLocaleString('en')}
		</p>
		<ol class="list" start={range.from}>
			{#each data.characters as c (c.href)}
				<li class="row">
					<span class="rank">{c.rank}</span>
					<a class="name" href={c.href}>
						<span
							class="class-dot"
							style={`background: ${classColorVar(c.className, 'currentColor')};`}
							aria-hidden="true"
						></span>
						{c.name}
					</a>
					<span class="detail">
						{[c.specName, c.className].filter(Boolean).join(' ')}
					</span>
					<span class="detail">{c.realmName} ({c.region})</span>
					<span class="score">
						<ScoreColor score={c.score}>{c.score.toLocaleString('en')}</ScoreColor>
					</span>
				</li>
			{/each}
		</ol>
	{:else}
		<p class="range">No characters to list yet.</p>
	{/if}

	<Pager base={TOP_CHARACTERS_PATH} page={data.page} pages={data.pages} label="Top characters" />
</main>
<Footer />

<style>
	.page-header {
		display: flex;
		flex-direction: column;
		gap: 6px;
		max-width: 72ch;
		padding-bottom: clamp(20px, 3vw, 32px);
	}

	.page-eyebrow {
		font-family: var(--font-body);
		font-size: 0.75rem;
		font-weight: 500;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: hsl(var(--link));
		margin: 0;
	}

	.page-title {
		font-family: var(--font-heading);
		font-size: clamp(1.75rem, 4vw, 2.5rem);
		font-weight: 700;
		line-height: 1.08;
		letter-spacing: -0.02em;
		margin: 0;
	}

	.page-lede {
		font-size: 0.9375rem;
		line-height: 1.45;
		color: hsl(var(--muted-foreground));
		margin: 0;
	}

	.crumb-link {
		color: inherit;
		text-decoration: none;
	}

	.crumb-link:hover {
		text-decoration: underline;
	}

	.range {
		margin: 0 0 12px;
		font-size: 0.875rem;
		color: hsl(var(--muted-foreground));
	}

	.list {
		list-style: none;
		margin: 0;
		padding: 0;
		max-width: 880px;
		border-top: 1px solid hsl(var(--border));
	}

	.row {
		display: grid;
		grid-template-columns: 3.5rem minmax(0, 1.4fr) minmax(0, 1.2fr) minmax(0, 1.2fr) 4rem;
		align-items: center;
		gap: 12px;
		min-height: 44px;
		padding: 4px 0;
		border-bottom: 1px solid hsl(var(--border));
		font-size: 0.9375rem;
	}

	.rank,
	.score {
		font-variant-numeric: tabular-nums;
	}

	.rank {
		color: hsl(var(--muted-foreground));
	}

	.name {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		font-weight: 600;
		text-decoration: none;
		overflow-wrap: anywhere;
	}

	.name:hover {
		text-decoration: underline;
	}

	.name:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	.class-dot {
		flex: none;
		width: 8px;
		height: 8px;
		border-radius: 50%;
	}

	.detail {
		min-width: 0;
		color: hsl(var(--muted-foreground));
		overflow-wrap: anywhere;
	}

	.score {
		text-align: right;
		font-weight: 600;
	}

	@media (max-width: 640px) {
		.row {
			grid-template-columns: 2.75rem minmax(0, 1fr) 3.5rem;
			row-gap: 0;
			padding: 8px 0;
		}

		.detail {
			grid-column: 2 / 3;
			font-size: 0.8125rem;
		}

		.score {
			grid-column: 3;
			grid-row: 1;
		}
	}
</style>
