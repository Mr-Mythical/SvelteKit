<script lang="ts">
	/**
	 * Marks a player who supports the site on Patreon. A thank-you only: no tool
	 * depends on it. With `href` it links to the support page, for anyone
	 * curious about it.
	 */
	import Heart from '@lucide/svelte/icons/heart';

	interface Props {
		/** Smaller, for table rows and lists. */
		size?: 'default' | 'small';
		href?: string;
		/** Just the heart on phones, where a table has no room for the word. */
		iconOnNarrow?: boolean;
	}

	let { size = 'default', href, iconOnNarrow = false }: Props = $props();

	const TITLE = 'Supports Mr. Mythical on Patreon';
	const iconSize = $derived(size === 'small' ? 10 : 12);
</script>

{#if href}
	<a
		class="supporter-badge"
		class:small={size === 'small'}
		class:icon-on-narrow={iconOnNarrow}
		{href}
		title={TITLE}
	>
		<Heart size={iconSize} fill="currentColor" aria-hidden="true" /><span class="label"
			>Supporter</span
		>
	</a>
{:else}
	<span
		class="supporter-badge"
		class:small={size === 'small'}
		class:icon-on-narrow={iconOnNarrow}
		title={TITLE}
	>
		<Heart size={iconSize} fill="currentColor" aria-hidden="true" /><span class="label"
			>Supporter</span
		>
	</span>
{/if}

<style>
	.supporter-badge {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		flex-shrink: 0;
		padding: 2px 8px;
		border: 1px solid hsl(var(--link) / 0.35);
		border-radius: calc(var(--radius) - 2px);
		background: hsl(var(--primary));
		color: hsl(var(--primary-foreground));
		font-family: var(--font-body);
		font-size: 0.75rem;
		font-weight: 600;
		letter-spacing: 0;
		line-height: 1.3;
		text-transform: none;
		white-space: nowrap;
		text-decoration: none;
		vertical-align: middle;
	}

	.supporter-badge.small {
		gap: 3px;
		padding: 0 6px;
		font-size: 0.6875rem;
	}

	a.supporter-badge:hover {
		border-color: hsl(var(--link));
	}

	a.supporter-badge:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	@media (max-width: 480px) {
		.icon-on-narrow {
			padding: 2px 5px;
		}

		/* Still read out by screen readers. */
		.icon-on-narrow .label {
			position: absolute;
			width: 1px;
			height: 1px;
			margin: -1px;
			padding: 0;
			overflow: hidden;
			clip: rect(0, 0, 0, 0);
			white-space: nowrap;
			border: 0;
		}
	}
</style>
