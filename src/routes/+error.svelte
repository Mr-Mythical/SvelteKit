<script lang="ts">
	import { page } from '$app/state';
	import SEO from '../components/seo.svelte';
	import Footer from '../components/layout/footer.svelte';
	import { PAGE_SEO } from '$lib/data/seoCopy';
	import { ADDONS_PAGE, GEARING, SCORE_CALCULATOR } from '$lib/data/siteNav';

	const is404 = $derived(page.status === 404);
	const seo = $derived(is404 ? PAGE_SEO.notFound : PAGE_SEO.error);
	const heading = $derived(is404 ? 'Page not found.' : 'Something went wrong.');
	// Pages can pass a specific 404 reason (e.g. an unknown character); the
	// framework default message is "Not Found".
	const specific404 = $derived(
		page.error?.message && page.error.message !== 'Not Found' ? page.error.message : null
	);
	const body = $derived(
		is404
			? (specific404 ?? 'That URL is missing. Try one of the tools below.')
			: (page.error?.message ?? 'The page failed to load.')
	);
	// A missing character, guild or team: lead with the page that finds another.
	const retry = $derived.by(() => {
		const path = page.url.pathname;
		if (path.startsWith('/character/')) return { href: '/character', label: 'Look up a character' };
		if (path.startsWith('/guild/')) return { href: '/guild', label: 'Look up a guild' };
		if (path.startsWith('/t/')) return { href: '/team', label: 'Plan a team' };
		return null;
	});
</script>

<SEO title={seo.title} description={seo.description} robots="noindex" />

<main class="container mx-auto max-w-3xl px-4 py-12">
	<p class="text-muted-foreground mb-2 text-sm font-semibold tracking-wide uppercase">
		{page.status}
	</p>
	<h1 class="mb-4 text-3xl font-bold">{heading}</h1>
	<p class="text-muted-foreground mb-8">{body}</p>
	<nav class="flex flex-col gap-3" aria-label="Helpful links">
		{#if retry}
			<a class="text-link font-semibold" href={retry.href}>{retry.label}</a>
		{/if}
		<a class="text-link font-semibold" href="/">Home</a>
		{#each [SCORE_CALCULATOR, GEARING, ADDONS_PAGE] as link (link.href)}
			<a class="text-link font-semibold" href={link.href}>{link.label}</a>
		{/each}
	</nav>
</main>

<Footer />
