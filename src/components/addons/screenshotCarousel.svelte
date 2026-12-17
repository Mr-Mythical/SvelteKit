<script lang="ts">
	import { onMount } from 'svelte';
	import { fade, fly } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import type { AddonScreenshot } from '$lib/data/addons';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Pause from '@lucide/svelte/icons/pause';
	import Play from '@lucide/svelte/icons/play';

	interface Props {
		shots: AddonScreenshot[];
		/** Accessible name for the carousel region */
		label?: string;
		/** Auto-advance interval in ms (0 disables). Default 5s. */
		intervalMs?: number;
	}

	let { shots, label = 'Addon screenshots', intervalMs = 5000 }: Props = $props();

	let index = $state(0);
	// Hover and focus pause separately, so the mouse leaving does not restart
	// the slides while keyboard focus is still inside (and the other way round).
	let hovered = $state(false);
	let focusWithin = $state(false);
	/** Set by the pause button, or by moving the slides by hand (WAI carousel pattern). */
	let userPaused = $state(false);
	let reducedMotion = $state(false);
	/** 1 = forward (next), -1 = back (prev) */
	let direction = $state(1);

	const current = $derived(shots[index] ?? shots[0]);
	const count = $derived(shots.length);
	/** Whether the slides can move by themselves at all (and so need a pause button). */
	const canRotate = $derived(intervalMs > 0 && count > 1 && !reducedMotion);
	const autoplay = $derived(canRotate && !userPaused && !hovered && !focusWithin);
	const duration = $derived(reducedMotion ? 0 : 420);

	function prev() {
		if (count <= 1) return;
		userPaused = true;
		direction = -1;
		index = (index - 1 + count) % count;
	}

	function next() {
		if (count <= 1) return;
		userPaused = true;
		direction = 1;
		index = (index + 1) % count;
	}

	function goTo(i: number) {
		userPaused = true;
		if (i === index) return;
		direction = i > index ? 1 : -1;
		index = i;
	}

	// Arrow keys work on any of the carousel's own buttons. The region itself is
	// not a tab stop: it holds no control of its own, and a focusable
	// non-interactive element is an a11y error.
	function onKeydown(e: KeyboardEvent) {
		if (e.key === 'ArrowLeft') {
			e.preventDefault();
			prev();
		} else if (e.key === 'ArrowRight') {
			e.preventDefault();
			next();
		}
	}

	function onFocusOut(e: FocusEvent) {
		// Moving focus between the carousel's own buttons is not leaving it.
		const to = e.relatedTarget as Node | null;
		if (!to || !(e.currentTarget as HTMLElement).contains(to)) focusWithin = false;
	}

	onMount(() => {
		reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
	});

	$effect(() => {
		// One interval runs while autoplay is on. Moving by hand pauses the
		// slides (userPaused) rather than restarting a timer, so the interval
		// does not need to restart after each slide change.
		if (!autoplay) return;
		const id = window.setInterval(() => {
			direction = 1;
			index = (index + 1) % count;
		}, intervalMs);
		return () => window.clearInterval(id);
	});
</script>

{#if current}
	<div
		class="carousel"
		role="region"
		aria-roledescription="carousel"
		aria-label={label}
		onmouseenter={() => (hovered = true)}
		onmouseleave={() => (hovered = false)}
		onfocusin={() => (focusWithin = true)}
		onfocusout={onFocusOut}
	>
		<figure class="frame">
			<div class="viewport">
				{#key current.src}
					<img
						src={current.src}
						alt={current.alt}
						width="960"
						height="600"
						loading={index === 0 ? 'eager' : 'lazy'}
						decoding="async"
						style:object-position={current.objectPosition ?? 'top center'}
						in:fly={{ x: direction * 28, duration, opacity: 0, easing: cubicOut }}
						out:fly={{ x: direction * -28, duration, opacity: 0, easing: cubicOut }}
					/>
				{/key}
			</div>
			<!-- Silent while the slides move by themselves, so a screen reader is not
			     interrupted every few seconds; a move by hand reads the caption and position. -->
			<figcaption aria-live={autoplay ? 'off' : 'polite'} aria-atomic="true">
				{#key current.caption}
					<span class="caption" in:fade={{ duration: duration * 0.7, easing: cubicOut }}>
						{current.caption}
					</span>
				{/key}
				{#if count > 1}
					<span class="count">{index + 1} / {count}</span>
				{/if}
			</figcaption>
		</figure>

		{#if count > 1}
			<div class="controls">
				<button
					type="button"
					class="nav"
					onclick={prev}
					onkeydown={onKeydown}
					aria-label="Previous screenshot"
				>
					<ChevronLeft size={18} aria-hidden="true" />
				</button>
				<div class="dots" role="group" aria-label="Choose screenshot">
					{#each shots as shot, i (shot.src)}
						<button
							type="button"
							class="dot"
							class:is-active={i === index}
							aria-current={i === index ? 'true' : undefined}
							aria-label={`Screenshot ${i + 1}: ${shot.caption}`}
							onclick={() => goTo(i)}
							onkeydown={onKeydown}
						></button>
					{/each}
				</div>
				{#if canRotate}
					<button
						type="button"
						class="nav"
						onclick={() => (userPaused = !userPaused)}
						onkeydown={onKeydown}
						aria-label={userPaused ? 'Play the slideshow' : 'Pause the slideshow'}
					>
						{#if userPaused}
							<Play size={16} aria-hidden="true" />
						{:else}
							<Pause size={16} aria-hidden="true" />
						{/if}
					</button>
				{/if}
				<button
					type="button"
					class="nav"
					onclick={next}
					onkeydown={onKeydown}
					aria-label="Next screenshot"
				>
					<ChevronRight size={18} aria-hidden="true" />
				</button>
			</div>
		{/if}
	</div>
{/if}

<style>
	.carousel {
		display: flex;
		flex-direction: column;
		gap: 10px;
		min-width: 0;
	}

	.frame {
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
		min-width: 0;
	}

	.viewport {
		position: relative;
		overflow: hidden;
		aspect-ratio: 960 / 600;
		border: 1px solid hsl(var(--border));
		border-radius: 8px;
		background: hsl(var(--card));
	}

	.viewport img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
		object-position: top center;
		display: block;
	}

	.frame figcaption {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 6px 12px;
		font-family: var(--font-body);
		font-size: 0.8125rem;
		line-height: 1.4;
		color: hsl(var(--muted-foreground));
		min-height: 1.4em;
	}

	.caption {
		min-width: 0;
		flex: 1;
	}

	.count {
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.controls {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}

	.nav {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 32px;
		height: 32px;
		padding: 0;
		border: 1px solid hsl(var(--border));
		border-radius: 6px;
		background: hsl(var(--background));
		color: hsl(var(--foreground));
		cursor: pointer;
		transition:
			color 150ms cubic-bezier(0.25, 1, 0.5, 1),
			border-color 150ms cubic-bezier(0.25, 1, 0.5, 1);
	}

	.nav:hover {
		color: hsl(var(--link));
		border-color: hsl(var(--link));
	}

	.nav:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	.dots {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		flex: 1;
	}

	/* A 24px hit area (WCAG 2.5.8) around the small visible dot. */
	.dot {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		padding: 0;
		border: none;
		border-radius: 999px;
		background: none;
		cursor: pointer;
	}

	.dot::before {
		content: '';
		width: 8px;
		height: 8px;
		border-radius: 999px;
		background: hsl(var(--muted-foreground) / 0.35);
		transition:
			background-color 200ms cubic-bezier(0.25, 1, 0.5, 1),
			transform 200ms cubic-bezier(0.25, 1, 0.5, 1);
	}

	.dot.is-active::before {
		background: hsl(var(--link));
		transform: scale(1.25);
	}

	.dot:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: -2px;
	}

	@media (prefers-reduced-motion: reduce) {
		.nav,
		.dot::before {
			transition: none;
		}
	}
</style>
