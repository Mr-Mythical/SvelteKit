<script lang="ts">
	import { Toaster } from 'svelte-sonner';
	import SEO from '../../components/seo.svelte';
	import Footer from '../../components/layout/footer.svelte';
	import TeamPlanner from '../../components/calculator/teamPlanner.svelte';
	import SaveTeamButton from '../../components/calculator/saveTeamButton.svelte';
	import { PAGE_SEO } from '$lib/data/seoCopy';
	import { parseMemberKey } from '$lib/calculations/teamPlan';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	let current = $state<{ keys: string[]; level: number | null }>({ keys: [], level: null });

	function memberNames(keys: string[]): string {
		return keys
			.map((key) => parseMemberKey(key)?.name ?? key)
			.map((name) => name.charAt(0).toUpperCase() + name.slice(1))
			.join(', ');
	}
</script>

<SEO title={PAGE_SEO.team.title} description={PAGE_SEO.team.description} />

<main class="container mx-auto px-4 py-8">
	<header class="page-header">
		<p class="page-eyebrow">Team planner</p>
		<h1 class="page-title">See which keys lift your whole group.</h1>
		<p class="page-lede">
			Add up to five characters, pick a key level, and get the dungeons ranked by total Mythic+
			score gained. Planning for one character?
			<a class="page-link" href="/rating-calculator">Open the score calculator.</a>
		</p>
	</header>

	{#if data.savedTeams.length > 0}
		<section class="saved" aria-labelledby="saved-heading">
			<h2 id="saved-heading" class="saved-label">Your saved teams</h2>
			<ul class="saved-list">
				{#each data.savedTeams as team (team.code)}
					<li>
						<a class="saved-team" href={team.path}>
							<span class="saved-name">{team.name}</span>
							<span class="saved-members">{memberNames(team.members)}</span>
						</a>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	<TeamPlanner standalone onchange={(state) => (current = state)}>
		{#snippet actions()}
			<SaveTeamButton members={current.keys} level={current.level} />
		{/snippet}
	</TeamPlanner>
	<Toaster richColors />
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
		letter-spacing: 0.12em;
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
		color: hsl(var(--foreground));
		margin: 0;
	}

	.page-lede {
		font-family: var(--font-body);
		font-size: 0.9375rem;
		line-height: 1.45;
		color: hsl(var(--muted-foreground));
		margin: 0;
	}

	.page-link {
		color: hsl(var(--link));
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.saved {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding-bottom: clamp(20px, 3vw, 28px);
	}

	.saved-label {
		font-family: var(--font-body);
		font-size: 0.75rem;
		font-weight: 500;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: hsl(var(--muted-foreground));
		margin: 0;
	}

	.saved-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr));
		gap: 8px;
	}

	.saved-team {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-height: 44px;
		padding: 10px 14px;
		border: 1px solid hsl(var(--border));
		border-radius: 8px;
		background: hsl(var(--card));
		color: hsl(var(--foreground));
		text-decoration: none;
	}

	.saved-team:hover {
		border-color: hsl(var(--foreground));
	}

	.saved-team:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	.saved-name {
		font-family: var(--font-heading);
		font-size: 1rem;
		font-weight: 700;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.saved-members {
		font-family: var(--font-body);
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
