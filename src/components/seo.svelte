<script lang="ts">
	import { page } from '$app/state';
	import {
		breadcrumbListJsonLd,
		canonicalUrl,
		organizationJsonLd,
		SITE_LOGO,
		SITE_NAME,
		webPageJsonLd,
		websiteJsonLd
	} from '$lib/seo';
	import { serializeJsonLd } from '$lib/jsonLd';

	interface Props {
		title?: string;
		description?: string;
		image?: string;
		/** Pixel size of `image`, when known (lets previews lay out before loading). */
		imageSize?: { width: number; height: number };
		keywords?: string;
		schemas?: Record<string, unknown>[];
		robots?: string;
		/**
		 * The address link previews treat as the page shared, when it is not the
		 * canonical one: a share link whose preview differs from the page's own.
		 */
		shareUrl?: string;
	}

	let {
		title = '',
		description = '',
		image = SITE_LOGO,
		imageSize,
		keywords = '',
		schemas = [],
		robots = '',
		shareUrl
	}: Props = $props();

	const canonical = $derived(canonicalUrl(page.url.pathname, page.url.searchParams));
	const jsonLdBlocks = $derived.by(() => {
		const blocks: { key: string; json: string }[] = [
			{ key: 'website', json: serializeJsonLd(websiteJsonLd()) },
			{ key: 'organization', json: serializeJsonLd(organizationJsonLd()) },
			{ key: 'webpage', json: serializeJsonLd(webPageJsonLd(title, description, canonical)) }
		];
		const crumbs = breadcrumbListJsonLd(page.url.pathname);
		if (crumbs) blocks.push({ key: 'breadcrumb', json: serializeJsonLd(crumbs) });
		for (const [index, schema] of schemas.entries()) {
			const type = typeof schema['@type'] === 'string' ? schema['@type'] : 'schema';
			blocks.push({ key: `${type}-${index}`, json: serializeJsonLd(schema) });
		}
		return blocks;
	});
	// A large-image card needs a picture of at least 300 x 157. The site logo is
	// 180 x 180, so pages that only have the logo get the small summary card.
	const twitterCard = $derived(image === SITE_LOGO ? 'summary' : 'summary_large_image');
</script>

<svelte:head>
	<title>{title}</title>

	<link rel="canonical" href={canonical} />

	<meta name="description" content={description} />
	{#if keywords}
		<meta name="keywords" content={keywords} />
	{/if}
	{#if robots}
		<meta name="robots" content={robots} />
	{/if}

	<meta property="og:site_name" content={SITE_NAME} />
	<meta property="og:url" content={shareUrl ?? canonical} />
	<meta property="og:type" content="website" />
	<meta property="og:title" content={title} />
	<meta property="og:description" content={description} />
	<meta property="og:image" content={image} />
	{#if imageSize}
		<meta property="og:image:width" content={String(imageSize.width)} />
		<meta property="og:image:height" content={String(imageSize.height)} />
	{/if}
	<meta property="og:image:alt" content={title || SITE_NAME} />

	<meta name="twitter:card" content={twitterCard} />
	<meta property="twitter:domain" content="mrmythical.com" />
	<meta property="twitter:url" content={shareUrl ?? canonical} />
	<meta name="twitter:title" content={title} />
	<meta name="twitter:description" content={description} />
	<meta name="twitter:image" content={image} />

	{#each jsonLdBlocks as block (block.key)}
		<!-- block.json comes from serializeJsonLd, which escapes '<', so text in it cannot close the tag. -->
		<!-- eslint-disable-next-line svelte/no-at-html-tags -- block.json is escaped by serializeJsonLd -->
		{@html `<script type="application/ld+json">${block.json}</script>`}
	{/each}
</svelte:head>
