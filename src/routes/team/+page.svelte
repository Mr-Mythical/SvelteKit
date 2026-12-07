<script lang="ts">
	import { Toaster } from 'svelte-sonner';
	import SEO from '../../components/seo.svelte';
	import Footer from '../../components/layout/footer.svelte';
	import TeamPlanner from '../../components/calculator/teamPlanner.svelte';
	import { PAGE_SEO } from '$lib/data/seoCopy';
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
	<TeamPlanner standalone />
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
</style>
