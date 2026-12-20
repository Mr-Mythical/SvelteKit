<script lang="ts">
	import { onMount } from 'svelte';
	import Pause from '@lucide/svelte/icons/pause';
	import Play from '@lucide/svelte/icons/play';

	interface Content {
		src: string;
		variant: string;
	}

	/** RestedXP affiliate banners. Each says the same thing over different artwork. */
	const content: Content[] = [
		{ src: '/assets/content-default.png', variant: 'default' },
		{ src: '/assets/content-classic.png', variant: 'classic' },
		{ src: '/assets/content-hardcore.png', variant: 'hardcore' },
		{ src: '/assets/content-expansion.png', variant: 'expansion' },
		{ src: '/assets/content-pandaria.png', variant: 'adventure' }
	];

	/** What the banner image says, for screen readers. */
	const AD_ALT = 'RXP premium guides: level ultra-fast. Claim 10% off now!';
	const ROTATE_MS = 15_000;

	let currentIndex = $state(0);
	let mounted = $state(false);
	let adBlocked = $state(false);
	let showPatreon = $state(false);
	let rotationCount = 0;
	// The banner only moves on while nobody is reading or using it (WCAG 2.2.2).
	let hovered = $state(false);
	let focusWithin = $state(false);
	let userPaused = $state(false);
	let reducedMotion = $state(false);

	let currentContent = $derived(content[currentIndex] ?? content[0]);
	/** With an ad blocker only the Patreon panel shows, so there is nothing to rotate. */
	const canRotate = $derived(mounted && !adBlocked && !reducedMotion);
	const rotating = $derived(canRotate && !userPaused && !hovered && !focusWithin);

	onMount(() => {
		mounted = true;
		reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

		// Detect ad blockers by checking if typical ad-class elements are hidden
		const testAd = document.createElement('div');
		testAd.className = 'ad ads advertisement banner-ad';
		testAd.style.cssText = 'height:1px;width:1px;position:absolute;left:-9999px;';
		document.body.appendChild(testAd);
		const timer = setTimeout(() => {
			const isBlocked = testAd.offsetHeight === 0 || testAd.offsetParent === null;
			adBlocked = isBlocked;
			if (isBlocked) showPatreon = true;
			testAd.remove();
		}, 100);
		return () => {
			clearTimeout(timer);
			testAd.remove();
		};
	});

	$effect(() => {
		if (!rotating) return;
		// Re-run when the banner changes, so picking one starts a fresh wait.
		void currentIndex;
		void showPatreon;
		const interval = setInterval(() => {
			currentIndex = (currentIndex + 1) % content.length;
			rotationCount += 1;
			// Every 2nd rotation, surface Patreon even when not blocked
			showPatreon = adBlocked || rotationCount % 2 === 0;
		}, ROTATE_MS);
		return () => clearInterval(interval);
	});

	function changeContent(index: number) {
		currentIndex = index;
		showPatreon = false;
	}

	function onFocusOut(event: FocusEvent) {
		const to = event.relatedTarget as Node | null;
		if (!to || !(event.currentTarget as HTMLElement).contains(to)) focusWithin = false;
	}
</script>

<!-- Content Showcase -->
<!-- The pointer and focus handlers only pause the rotation; they are not controls. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<section
	class="mt-6 flex w-full flex-col items-center justify-center"
	data-content-type="showcase"
	onmouseenter={() => (hovered = true)}
	onmouseleave={() => (hovered = false)}
	onfocusin={() => (focusWithin = true)}
	onfocusout={onFocusOut}
>
	{#if adBlocked || showPatreon}
		<!-- Patreon fallback / rotation -->
		<!-- Same shape as the 728x90 banner at every width, so rotating never moves the page. -->
		<div
			class="relative mx-auto aspect-[728/90] w-full max-w-[728px] overflow-hidden rounded-lg border-2 border-purple-500 bg-gradient-to-r from-purple-500/10 to-pink-500/10 shadow-lg"
		>
			<a
				href="/support"
				class="flex h-full items-center justify-center gap-3 px-4 transition-transform hover:scale-105 sm:gap-4 sm:px-6"
				aria-label="Become a supporter and go ad-free"
			>
				<svg
					class="h-6 w-6 flex-shrink-0 text-purple-600 sm:h-10 sm:w-10"
					viewBox="0 0 569 546"
					fill="currentColor"
					xmlns="http://www.w3.org/2000/svg"
				>
					<circle cx="362.589996" cy="204.589996" r="204.589996" />
					<rect width="100" height="545.799988" fill="currentColor" />
				</svg>
				<div class="text-left">
					<p
						class="text-base leading-tight font-bold text-purple-700 sm:text-lg dark:text-purple-300"
					>
						Go ad-free <span class="font-medium sm:hidden">with Patreon</span>
					</p>
					<p class="hidden text-xs leading-tight text-gray-700 sm:block dark:text-gray-200">
						Every tool here is free. Supporters on Patreon keep it that way and browse without ads.
					</p>
				</div>
			</a>
		</div>
	{:else}
		<div
			class="relative mx-auto aspect-[728/90] w-full max-w-[728px] overflow-hidden rounded-lg shadow-lg"
		>
			<a
				href="https://shop.restedxp.com/ref/Braunerr/"
				target="_blank"
				rel="sponsored noopener noreferrer"
				class="block h-full transition-transform hover:scale-105"
			>
				<!-- The link is named by its contents, so the words on the banner (the
				     image's alt) are in its name for voice control, with the ad and
				     new-tab notes around them for screen readers. -->
				<span class="sr-only">Ad:</span>
				<img
					src={currentContent.src}
					alt={AD_ALT}
					width="728"
					height="90"
					loading="eager"
					class="block h-full w-full"
					style="aspect-ratio: 728/90;"
				/>
				<span class="sr-only">(RestedXP affiliate link, opens in a new tab)</span>
			</a>
			<span
				class="pointer-events-none absolute top-0 left-0 rounded-br-md bg-black/70 px-1.5 text-[10px] leading-4 font-semibold tracking-wide text-white uppercase"
				aria-hidden="true"
			>
				Ad
			</span>
		</div>
	{/if}

	<!-- Always the same height, so the controls appearing after load never move the page. -->
	<div class="flex h-6 w-full max-w-[728px] items-center justify-center gap-1">
		{#if mounted && !adBlocked}
			<div class="flex" role="group" aria-label="Choose a banner">
				{#each content as item, index (item.variant)}
					{@const shown = !showPatreon && index === currentIndex}
					<button
						type="button"
						class="group focus-visible:outline-ring grid h-6 w-6 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
						onclick={() => changeContent(index)}
						aria-current={shown ? 'true' : undefined}
						aria-label={`Show RestedXP ad ${index + 1} of ${content.length}`}
					>
						<span
							class="block h-2 w-2 rounded-full motion-safe:transition-colors {shown
								? 'bg-link'
								: 'bg-muted-foreground/40 group-hover:bg-muted-foreground/70'}"
						></span>
					</button>
				{/each}
			</div>
			{#if canRotate}
				<button
					type="button"
					class="text-muted-foreground hover:text-foreground focus-visible:outline-ring grid h-6 w-6 place-items-center rounded focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
					onclick={() => (userPaused = !userPaused)}
					aria-label={userPaused ? 'Start rotating the banner' : 'Stop rotating the banner'}
				>
					{#if userPaused}
						<Play size={12} aria-hidden="true" />
					{:else}
						<Pause size={12} aria-hidden="true" />
					{/if}
				</button>
			{/if}
		{/if}
	</div>
</section>

<style>
	@media (max-width: 768px) {
		section :global(img) {
			max-width: 100%;
			height: auto;
		}
	}
</style>
