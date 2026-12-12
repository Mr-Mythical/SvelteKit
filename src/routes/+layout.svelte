<script>
	import '../app.css';
	import { onMount } from 'svelte';
	import { afterNavigate } from '$app/navigation';
	import { initUsageTracking, track, trackArrival } from '$lib/analytics/client';
	import { loadMissingScoreTiers } from '$lib/ui/scoreTiers.svelte';
	import { ModeWatcher } from 'mode-watcher';
	import Header from '../components/layout/header.svelte';
	import ContentShowcase from '../components/layout/contentShowcase.svelte';
	/** @type {{children?: import('svelte').Snippet, data: import('./$types').LayoutData}} */
	let { children, data } = $props();

	onMount(() => {
		initUsageTracking();
		void loadMissingScoreTiers();
	});
	afterNavigate((navigation) => {
		track('pageview');
		if (navigation.type === 'enter') trackArrival();
	});
</script>

<svelte:head>
	<!-- Ads are not loaded for supporters. -->
	{#if !data.supporter}
		<script
			async
			src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-6044815477043049"
			crossorigin="anonymous"
		></script>
	{/if}
	<link
		rel="alternate"
		type="application/rss+xml"
		title="Mr. Mythical RSS"
		href="https://mrmythical.com/feed.xml"
	/>
</svelte:head>

<ModeWatcher />
<Header />
{#if !data.supporter}
	<ContentShowcase />
{/if}

{@render children?.()}
