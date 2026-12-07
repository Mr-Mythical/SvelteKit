<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import AccountPanel from './accountPanel.svelte';
	import { loadAccount } from '$lib/account/accountStore.svelte';

	interface Props {
		battletag: string;
		supporter: boolean;
		/** Called when the menu opens, so the header can close its other panels. */
		onopen?: () => void;
	}

	let { battletag, supporter, onopen }: Props = $props();

	const uid = $props.id();
	const panelId = `${uid}-panel`;
	let open = $state(false);
	let root: HTMLDivElement | undefined = $state();
	let trigger: HTMLButtonElement | undefined = $state();

	const tagName = $derived(battletag.split('#')[0]);

	afterNavigate(() => {
		open = false;
	});

	function close(returnFocus = false) {
		open = false;
		if (returnFocus) trigger?.focus();
	}

	function onWindowPointerDown(event: PointerEvent) {
		if (open && root && !root.contains(event.target as Node)) close();
	}

	function onWindowKeydown(event: KeyboardEvent) {
		if (open && event.key === 'Escape') close(true);
	}

	function onfocusout(event: FocusEvent) {
		if (open && !root?.contains(event.relatedTarget as Node | null)) close();
	}
</script>

<svelte:window onpointerdown={onWindowPointerDown} onkeydown={onWindowKeydown} />

<div class="profile" bind:this={root} {onfocusout}>
	<button
		bind:this={trigger}
		type="button"
		class="trigger"
		aria-expanded={open}
		aria-controls={panelId}
		aria-label={`Your profile: ${battletag}`}
		onclick={() => {
			open = !open;
			if (open) onopen?.();
		}}
		onpointerenter={() => void loadAccount()}
		onfocus={() => void loadAccount()}
	>
		<span class="avatar" aria-hidden="true">{tagName.charAt(0).toUpperCase()}</span>
		<span class="name">{tagName}</span>
		<ChevronDown size={14} class="chevron" aria-hidden="true" />
	</button>

	{#if open}
		<div class="pop" id={panelId}>
			<AccountPanel {battletag} {supporter} onnavigate={() => close()} />
		</div>
	{/if}
</div>

<style>
	.profile {
		position: relative;
	}

	.trigger {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: 36px;
		padding: 0 8px 0 4px;
		border: 1px solid hsl(var(--border));
		border-radius: 999px;
		background: transparent;
		color: hsl(var(--foreground));
		font-family: var(--font-body);
		font-size: 0.85rem;
		font-weight: 600;
		cursor: pointer;
		transition: background-color 150ms cubic-bezier(0.25, 1, 0.5, 1);
	}

	.trigger:hover,
	.trigger[aria-expanded='true'] {
		background: hsl(var(--secondary));
	}

	.trigger:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	.avatar {
		width: 28px;
		height: 28px;
		border-radius: 50%;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 0.8rem;
		font-weight: 700;
		color: hsl(var(--background));
		background: hsl(var(--link));
	}

	.name {
		max-width: 120px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.trigger :global(.chevron) {
		color: hsl(var(--muted-foreground));
		transition: transform 150ms cubic-bezier(0.25, 1, 0.5, 1);
	}

	.trigger[aria-expanded='true'] :global(.chevron) {
		transform: rotate(180deg);
	}

	.pop {
		position: absolute;
		top: calc(100% + 8px);
		right: 0;
		z-index: 60;
		width: 340px;
		max-height: calc(100vh - 80px);
		overflow-y: auto;
		padding: 8px;
		background: hsl(var(--popover));
		border: 1px solid hsl(var(--border));
		border-radius: 12px;
		box-shadow: 0 16px 40px -16px hsl(0 0% 0% / 0.4);
	}

	@media (max-width: 1180px) {
		.name {
			display: none;
		}

		.trigger {
			padding-right: 6px;
		}
	}

	/* Phones and tablets: an avatar button, and the menu as a sheet under the header. */
	@media (max-width: 1023.98px) {
		.trigger {
			padding: 0;
			width: 36px;
			justify-content: center;
			border: 0;
		}

		.trigger :global(.chevron) {
			display: none;
		}

		.pop {
			position: fixed;
			top: 64px;
			left: 8px;
			right: 8px;
			width: auto;
			max-height: calc(100dvh - 72px);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.trigger,
		.trigger :global(.chevron) {
			transition: none;
		}
	}
</style>
