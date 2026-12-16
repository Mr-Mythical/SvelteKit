<script lang="ts">
	import type { GearPiece } from '$lib/gearing/types';
	import { formatDelta } from '$lib/gearing/model';
	import {
		wowheadIconJpgUrl,
		wowheadItemDataAttr,
		wowheadItemHref,
		wowheadItemRefFromPiece,
		resolveItemIconName
	} from '$lib/gearing/wowhead';
	import { scheduleWowheadRefresh } from '$lib/gearing/wowheadRefresh';

	interface Props {
		piece: Pick<GearPiece, 'itemId' | 'link' | 'ilvl' | 'name'>;
		/**
		 * The icon toggles the item in or out of a selection (the Season BiS
		 * grid). Without it the icon is a plain link to the item on Wowhead.
		 */
		selectable?: boolean;
		/** Included in BiS search (green) vs deselected (red, crossed out). Only with `selectable`. */
		selected?: boolean;
		/** The toggle is shown but cannot be switched on; say why in `title`. */
		toggleDisabled?: boolean;
		/** Currently equipped baseline icon (gold) — not toggled in/out of search. */
		equipped?: boolean;
		/** Highlight as BiS pick after a finished scan. */
		bis?: boolean;
		/**
		 * ΔDPS badge (estimate before scan, or actual after).
		 * Prefer showing actual when both are known.
		 */
		delta?: number | null;
		/** When true, badge label is treated as post-scan actual gain. */
		deltaIsActual?: boolean;
		/** Neutral grey treatment (e.g. farm loot that is not an upgrade). */
		muted?: boolean;
		class?: string;
		onclick?: (e: MouseEvent) => void;
		/** Hover text; also read to screen readers as the icon's description. */
		title?: string;
	}

	let {
		piece,
		selectable = false,
		selected = true,
		toggleDisabled = false,
		equipped = false,
		bis = false,
		delta = null,
		deltaIsActual = false,
		muted = false,
		class: className = '',
		onclick,
		title
	}: Props = $props();

	const uid = $props.id();
	const descriptionId = `${uid}-description`;

	const ref = $derived(wowheadItemRefFromPiece(piece));
	const label = $derived(piece.name || `Item ${piece.itemId}`);
	const showDelta = $derived(!equipped && delta != null && Number.isFinite(delta));
	const deltaLabel = $derived(showDelta ? formatDelta(delta as number) : '');
	/** Only toggles can be in or out; equipped icons are the baseline, never toggled. */
	const isToggle = $derived(selectable && !equipped);
	const selectionClass = $derived(
		equipped ? 'is-equipped' : isToggle ? (selected ? 'is-selected' : 'is-deselected') : ''
	);
	/** What a screen reader hears: the item, then its gain, as the badge shows it. */
	const accessibleName = $derived.by(() => {
		const parts = [equipped ? `Equipped ${label}` : label];
		if (showDelta) {
			parts.push(deltaIsActual ? `actual gain ${deltaLabel} DPS` : `estimated ${deltaLabel} DPS`);
		}
		if (bis) parts.push('in the BiS loadout');
		return parts.join(', ');
	});
	let iconName = $state<string | null>(null);
	let tipEl = $state<HTMLAnchorElement | null>(null);

	$effect(() => {
		const id = Number(piece.itemId);
		if (!Number.isFinite(id) || id <= 0) return;
		let cancelled = false;
		void resolveItemIconName(id).then((name) => {
			if (!cancelled && name) iconName = name;
		});
		return () => {
			cancelled = true;
		};
	});

	/**
	 * Wowhead refreshLinks iconizes the tip <a> by injecting nodes and/or a small
	 * repeating background-image. Strip children and wipe inline styles so only our
	 * <img> artwork remains visible; the invisible tip still drives tooltips.
	 * The observer's callbacks run after sanitize has returned, so its own
	 * changes only queue one more callback, which then finds nothing to do.
	 */
	$effect(() => {
		const el = tipEl;
		if (!el || typeof MutationObserver === 'undefined') return;

		const sanitize = () => {
			while (el.firstChild) el.removeChild(el.firstChild);
			if (el.hasAttribute('style')) el.removeAttribute('style');
		};

		sanitize();
		const obs = new MutationObserver(sanitize);
		obs.observe(el, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ['style']
		});
		// Shared with every other icon mounted in the same pass.
		scheduleWowheadRefresh();
		return () => {
			obs.disconnect();
		};
	});

	function toggle(e: MouseEvent) {
		if (toggleDisabled) return;
		onclick?.(e);
	}

	/**
	 * A plain click on a toggle switches it. Any other click (or a modified
	 * one, such as a ctrl-click) is left to the link, which opens Wowhead.
	 */
	function onTipClick(e: MouseEvent) {
		if (!isToggle) return;
		if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
		e.preventDefault();
		toggle(e);
	}
</script>

{#if ref}
	<span
		class={`item-icon ${selectionClass} ${bis ? 'is-bis' : ''} ${muted ? 'is-muted' : ''} ${isToggle ? 'is-toggle' : ''} ${isToggle && toggleDisabled ? 'is-toggle-disabled' : ''} ${className}`.trim()}
		{title}
	>
		{#if iconName}
			<img
				class="item-icon-art"
				src={wowheadIconJpgUrl(iconName)}
				alt=""
				width="36"
				height="36"
				draggable="false"
			/>
		{:else}
			<span class="item-icon-fallback" aria-hidden="true"></span>
		{/if}
		{#if isToggle && !selected}
			<!-- A cross, so "out of the search" does not rest on colour alone. -->
			<span class="item-icon-cross" aria-hidden="true"></span>
		{/if}
		{#if bis}
			<span class="item-icon-star" aria-hidden="true">★</span>
		{/if}
		{#if showDelta}
			<span
				class="item-icon-delta"
				class:is-up={(delta as number) > 0}
				class:is-down={(delta as number) < 0}
				class:is-actual={deltaIsActual}
				aria-hidden="true"
			>
				{deltaLabel}
			</span>
		{/if}
		{#if title}
			<span id={descriptionId} class="sr-only">{title}</span>
		{/if}
		{#if isToggle}
			<!--
				Keyboard and screen readers use this switch. The mouse uses the
				Wowhead link above it, which also shows the tooltip on hover.
			-->
			<button
				type="button"
				class="item-icon-toggle"
				aria-pressed={selected}
				aria-disabled={toggleDisabled ? 'true' : undefined}
				aria-label={accessibleName}
				aria-describedby={title ? descriptionId : undefined}
				onclick={toggle}
			></button>
		{/if}
		<a
			bind:this={tipEl}
			class="item-icon-tip"
			href={wowheadItemHref(ref)}
			data-wowhead={wowheadItemDataAttr(ref)}
			data-wh-icon="false"
			target="_blank"
			rel="noopener noreferrer"
			tabindex={isToggle ? -1 : undefined}
			aria-hidden={isToggle ? 'true' : undefined}
			aria-label={isToggle ? undefined : `${accessibleName} (Wowhead)`}
			aria-describedby={!isToggle && title ? descriptionId : undefined}
			onclick={onTipClick}
		></a>
	</span>
{:else}
	<span class={`item-icon ${className}`.trim()} title={label}></span>
{/if}

<style>
	.item-icon {
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 40px;
		height: 40px;
		min-width: 40px;
		min-height: 40px;
		margin: 0;
		padding: 0;
		border: 2px solid hsl(0 0% 40%);
		border-radius: 3px;
		background: hsl(0 0% 12%);
		box-sizing: border-box;
		cursor: pointer;
		flex-shrink: 0;
		line-height: 0;
		overflow: visible;
		vertical-align: top;
	}

	.item-icon-art {
		display: block;
		width: 36px;
		height: 36px;
		object-fit: cover;
		pointer-events: none;
		user-select: none;
		border-radius: 1px;
	}

	.item-icon-fallback {
		display: block;
		width: 36px;
		height: 36px;
		background: linear-gradient(135deg, hsl(0 0% 28%) 0%, hsl(0 0% 16%) 100%);
		pointer-events: none;
	}

	.item-icon-delta {
		position: absolute;
		left: 50%;
		bottom: -1px;
		z-index: 3;
		transform: translateX(-50%);
		pointer-events: none;
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.55rem;
		font-weight: 700;
		line-height: 1;
		letter-spacing: -0.02em;
		white-space: nowrap;
		padding: 1px 2px;
		border-radius: 2px;
		background: hsl(0 0% 8% / 0.92);
		color: hsl(0 0% 78%);
		text-shadow: 0 1px 1px hsl(0 0% 0% / 0.8);
	}

	.item-icon-delta.is-up {
		color: hsl(130 70% 52%);
	}

	.item-icon-delta.is-down {
		color: hsl(0 70% 58%);
	}

	.item-icon-delta.is-actual {
		outline: 1px solid hsl(45 90% 48% / 0.65);
	}

	/* Invisible hit-target for Wowhead tooltips — never show their icon backgrounds. */
	.item-icon-tip {
		position: absolute !important;
		inset: 0 !important;
		z-index: 2;
		display: block !important;
		margin: 0 !important;
		padding: 0 !important;
		border: 0 !important;
		width: auto !important;
		height: auto !important;
		min-width: 0 !important;
		min-height: 0 !important;
		background: transparent !important;
		background-image: none !important;
		background-size: 0 !important;
		background-repeat: no-repeat !important;
		opacity: 0 !important;
		text-decoration: none !important;
		overflow: hidden !important;
		font-size: 0 !important;
		line-height: 0 !important;
		color: transparent !important;
		box-shadow: none !important;
	}

	.item-icon-tip :global(*) {
		display: none !important;
	}

	/* Under the link, so the mouse keeps Wowhead's tooltip; keyboard focus lands here. */
	.item-icon-toggle {
		position: absolute;
		inset: 0;
		z-index: 1;
		margin: 0;
		padding: 0;
		border: 0;
		background: transparent;
		opacity: 0;
		cursor: pointer;
	}

	.item-icon.is-toggle-disabled .item-icon-tip {
		cursor: not-allowed;
	}

	.item-icon.is-selected {
		border-color: hsl(130 70% 38%);
		box-shadow: 0 0 0 1px hsl(130 70% 38% / 0.35);
	}

	.item-icon.is-equipped {
		border-color: hsl(45 85% 48%);
		box-shadow: 0 0 0 1px hsl(45 85% 48% / 0.45);
	}

	/*
	 * BiS picks sit in the same row as the gold equipped icon, so they get
	 * another hue, a double ring and a star rather than a second gold border.
	 */
	.item-icon.is-bis {
		border-color: hsl(200 90% 55%);
		box-shadow:
			0 0 0 2px hsl(0 0% 8%),
			0 0 0 4px hsl(200 90% 55%);
	}

	.item-icon-star {
		position: absolute;
		top: -7px;
		right: -7px;
		z-index: 3;
		pointer-events: none;
		font-size: 0.7rem;
		line-height: 1;
		padding: 1px 2px;
		border-radius: 999px;
		background: hsl(200 90% 55%);
		color: hsl(0 0% 8%);
	}

	/* A red diagonal across a deselected icon: "out" without relying on colour. */
	.item-icon-cross {
		position: absolute;
		inset: 0;
		z-index: 1;
		pointer-events: none;
		background: linear-gradient(
			to top right,
			transparent calc(50% - 1.5px),
			hsl(0 75% 55%) calc(50% - 1.5px),
			hsl(0 75% 55%) calc(50% + 1.5px),
			transparent calc(50% + 1.5px)
		);
	}

	.item-icon.is-deselected {
		border-color: hsl(0 65% 42%);
		box-shadow: 0 0 0 1px hsl(0 65% 42% / 0.25);
	}

	.item-icon.is-deselected .item-icon-art,
	.item-icon.is-deselected .item-icon-fallback {
		filter: grayscale(0.75) brightness(0.55);
		opacity: 0.9;
	}

	.item-icon.is-muted {
		border-color: hsl(0 0% 32%);
		box-shadow: none;
	}

	.item-icon.is-muted .item-icon-art,
	.item-icon.is-muted .item-icon-fallback {
		filter: grayscale(0.85) brightness(0.5);
		opacity: 0.72;
	}

	.item-icon.is-muted .item-icon-delta {
		color: hsl(0 0% 55%);
	}

	.item-icon:hover .item-icon-art,
	.item-icon:hover .item-icon-fallback {
		filter: brightness(1.08);
	}

	.item-icon.is-deselected:hover .item-icon-art,
	.item-icon.is-deselected:hover .item-icon-fallback {
		filter: grayscale(0.55) brightness(0.7);
	}

	.item-icon.is-muted:hover .item-icon-art,
	.item-icon.is-muted:hover .item-icon-fallback {
		filter: grayscale(0.7) brightness(0.58);
	}

	.item-icon:focus-within {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}
</style>
