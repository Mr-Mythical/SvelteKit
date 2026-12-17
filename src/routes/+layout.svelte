<script>
	// The fonts are served from this site, not Google Fonts, so a page view
	// sends nothing to Google unless ads are shown. Only the weights the CSS
	// uses; each file covers every script and the browser downloads only the
	// faces a page needs.
	import '@fontsource/league-spartan/400.css';
	import '@fontsource/league-spartan/500.css';
	import '@fontsource/league-spartan/600.css';
	import '@fontsource/league-spartan/700.css';
	import '@fontsource/league-spartan/800.css';
	import '@fontsource/roboto/400.css';
	// Italic is only used for small body text at weight 400 ("Updated: ..." lines,
	// score notes); browsers download it only on pages that use it.
	import '@fontsource/roboto/400-italic.css';
	import '@fontsource/roboto/500.css';
	import '@fontsource/roboto/600.css';
	import '@fontsource/roboto/700.css';
	import '@fontsource/roboto/800.css';
	import '../app.css';
	import { onMount } from 'svelte';
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { initUsageTracking, track, trackArrival } from '$lib/analytics/client';
	import { isNewPageview } from '$lib/analytics/pageview';
	import { loadMissingScoreTiers } from '$lib/ui/scoreTiers.svelte';
	import { ModeWatcher } from 'mode-watcher';
	import { SCRIPT_NONCE_PLACEHOLDER } from '$lib/ui/scriptNonce';
	import Header from '../components/layout/header.svelte';
	import ContentShowcase from '../components/layout/contentShowcase.svelte';
	/** @type {{children?: import('svelte').Snippet, data: import('./$types').LayoutData}} */
	let { children, data } = $props();

	// Ads are off for supporters, and on pages whose load returns `noAds`:
	// /discord/link carries a one-time link code in its URL, and the ad script
	// sends the page URL to Google.
	let showAds = $derived(!data.supporter && !page.data.noAds);

	onMount(() => {
		initUsageTracking();
		void loadMissingScoreTiers();
	});
	afterNavigate((navigation) => {
		if (isNewPageview(navigation)) track('pageview');
		if (navigation.type === 'enter') trackArrival();
	});
</script>

<svelte:head>
	<!-- Ads are not loaded for supporters, or on pages that opt out with noAds.
	     The nonce placeholder is filled in by hooks.server.ts, so the CSP lets
	     the script run. -->
	{#if showAds}
		<script
			async
			src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-6044815477043049"
			crossorigin="anonymous"
			nonce={SCRIPT_NONCE_PLACEHOLDER}
		></script>
	{/if}
	<link
		rel="alternate"
		type="application/rss+xml"
		title="Mr. Mythical RSS"
		href="https://mrmythical.com/feed.xml"
	/>
</svelte:head>

<!-- Its theme script must stay the last thing this layout puts in the head:
     hooks.server.ts fills the nonce in only up to the end of it. -->
<ModeWatcher nonce={SCRIPT_NONCE_PLACEHOLDER} />
<Header />
{#if showAds}
	<ContentShowcase />
{/if}

{@render children?.()}
