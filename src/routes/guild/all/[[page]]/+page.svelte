<script lang="ts">
	import SEO from '../../../../components/seo.svelte';
	import Footer from '../../../../components/layout/footer.svelte';
	import Pager from '../../../../components/directory/pager.svelte';
	import { allGuildsSeo } from '$lib/data/seoCopy';
	import { ALL_GUILDS_PATH, directoryRange } from '$lib/directory';

	let { data } = $props();

	const range = $derived(directoryRange(data.page, data.total));
	const seo = $derived(allGuildsSeo(data.page, data.pages));
</script>

<SEO title={seo.title} description={seo.description} />

<main class="container mx-auto px-4 py-8">
	<header class="page-header">
		<p class="page-eyebrow">
			<a href="/guild" class="crumb-link">Guild lookup</a>
		</p>
		<h1 class="page-title">Guild Mythic+ leaderboards.</h1>
		<p class="page-lede">
			Guilds someone has looked up here, most recently viewed first. Open one for every max-level
			member's score, best timed key and this week's gains.
		</p>
	</header>

	{#if data.guilds.length > 0}
		<p class="range">
			{range.from.toLocaleString('en')} to {range.to.toLocaleString('en')} of
			{data.total.toLocaleString('en')} guilds
		</p>
		<ul class="list">
			{#each data.guilds as g (g.href)}
				<li class="row">
					<a class="name" href={g.href}>{g.name}</a>
					<span class="detail">{g.realmName} ({g.region})</span>
				</li>
			{/each}
		</ul>
	{:else}
		<p class="range">No guilds to list yet.</p>
	{/if}

	<Pager base={ALL_GUILDS_PATH} page={data.page} pages={data.pages} label="Guilds" />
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
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
		column-gap: 24px;
		list-style: none;
		margin: 0;
		padding: 0;
		border-top: 1px solid hsl(var(--border));
	}

	.row {
		display: flex;
		flex-direction: column;
		justify-content: center;
		min-height: 52px;
		padding: 6px 0;
		border-bottom: 1px solid hsl(var(--border));
	}

	.name {
		font-size: 0.9375rem;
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

	.detail {
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}
</style>
