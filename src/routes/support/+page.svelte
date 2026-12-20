<script lang="ts">
	import { enhance } from '$app/forms';
	import { signIn } from '$lib/auth/client';
	import SEO from '../../components/seo.svelte';
	import Footer from '../../components/layout/footer.svelte';
	import { PAGE_SEO } from '$lib/data/seoCopy';
	import { track } from '$lib/analytics/client';
	import SupporterBadge from '../../components/supporterBadge.svelte';
	import { PATREON_URL } from '$lib/data/addons';
	import type { ActionData, PageData } from './$types';

	interface Props {
		data: PageData;
		form: ActionData;
	}

	let { data, form }: Props = $props();
	let busy = $state(false);

	// What supporters get. None of these gate a tool: every feature stays free.
	const perks = [
		{
			title: 'No ads',
			body: 'Connect Patreon below and ads and banners are gone on every page while your pledge is active.'
		},
		{
			title: 'A supporter badge',
			body: 'Your characters show a supporter badge on their pages and in guild leaderboards. You can hide it.'
		},
		{
			title: 'Supporter role in Discord',
			body: 'Link Discord in your Patreon settings to get the role automatically.'
		}
	];

	const signedIn = $derived(!!data.session?.user);
	const isSupporter = $derived(
		form && 'isSupporter' in form && form.isSupporter !== undefined
			? form.isSupporter
			: data.isSupporter
	);
	/** Patreon revoked the site's access: only reconnecting helps, not checking again. */
	const reconnect = $derived(Boolean(form && 'reconnect' in form && form.reconnect));
	const showBadge = $derived(
		form && 'showBadge' in form && form.showBadge !== undefined ? form.showBadge : data.showBadge
	);

	async function signInFirst() {
		track('sign_in_click', 'support');
		busy = true;
		try {
			await signIn('battlenet');
		} catch {
			busy = false;
		}
	}

	const submitting = () => {
		busy = true;
		return async ({ update }: { update: (opts?: { navigate?: boolean }) => Promise<void> }) => {
			// Stay put: coming back from Patreon the address has ?patreon=, which the
			// form's does not, and SvelteKit would go there and jump to the top.
			await update({ navigate: false });
			busy = false;
		};
	};
</script>

<SEO title={PAGE_SEO.support.title} description={PAGE_SEO.support.description} />

<main class="container mx-auto px-4 py-8">
	<header class="page-header">
		<p class="page-eyebrow">Support</p>
		<h1 class="page-title">Every tool is free. Supporters keep it that way.</h1>
		<p class="page-lede">
			Mr. Mythical is built by one player. Nothing here is locked behind payment, and that will not
			change. If the tools save you time, a Patreon pledge pays for hosting and development.
		</p>
	</header>

	<ul class="perks">
		{#each perks as perk (perk.title)}
			<li class="perk">
				<h2 class="perk-title">{perk.title}</h2>
				<p class="perk-body">{perk.body}</p>
			</li>
		{/each}
	</ul>

	<section class="status" aria-labelledby="status-heading">
		<h2 id="status-heading" class="col-label">Your status</h2>

		{#if data.outcome === 'failed'}
			<p class="note note--error" role="alert">Connecting Patreon did not complete. Try again.</p>
		{/if}
		{#if form?.message}
			<!-- A recheck that finds no pledge is news, not a failure: it gets a plain status line.
			     Revoked access is a failure the visitor has to fix, so it stays an error. -->
			{#if form && 'rechecked' in form && form.rechecked && !form.isSupporter && !reconnect}
				<p class="note" role="status">{form.message}</p>
			{:else}
				<p class="note note--error" role="alert">{form.message}</p>
			{/if}
		{/if}

		{#if isSupporter && data.connected && !form?.disconnected}
			<p class="status-line">You are a supporter. Ads are off. Thank you.</p>
			<div class="badge-setting">
				{#if showBadge}
					<p class="note">
						Your characters show <SupporterBadge size="small" /> on their pages and in guild leaderboards.
					</p>
				{:else}
					<p class="note">Your supporter badge is hidden.</p>
				{/if}
				<form method="POST" action="?/badge" use:enhance={submitting}>
					<input type="hidden" name="show" value={showBadge ? 'false' : 'true'} />
					<button type="submit" class="btn btn-quiet" disabled={busy}>
						{showBadge ? 'Hide my badge' : 'Show my badge'}
					</button>
				</form>
			</div>
		{:else if data.connected && !form?.disconnected}
			{#if reconnect}
				<p class="status-line">
					Patreon is connected, but this site can no longer read your pledge.
				</p>
			{:else}
				<p class="status-line">Patreon is connected, but there is no active pledge on it.</p>
				<p class="note">Just pledged? Check again and ads switch off straight away.</p>
			{/if}
		{:else if signedIn}
			<p class="status-line">Already a patron? Connect Patreon to switch ads off.</p>
		{:else}
			<p class="status-line">Sign in with Battle.net, then connect Patreon to switch ads off.</p>
		{/if}

		<div class="actions">
			<a
				class="btn btn-primary"
				href={PATREON_URL}
				target="_blank"
				rel="noopener noreferrer"
				data-track-label="patreon.com/support-page"
			>
				{isSupporter ? 'Manage pledge on Patreon' : 'Become a supporter on Patreon'}
			</a>

			{#if !signedIn}
				<button type="button" class="btn btn-ghost" onclick={signInFirst} disabled={busy}>
					{busy ? 'Redirecting to Battle.net…' : 'Sign in with Battle.net'}
				</button>
			{:else if !data.connected || form?.disconnected}
				{#if data.configured}
					<a
						class="btn btn-ghost"
						href="/api/patreon/connect"
						data-sveltekit-reload
						onclick={() => track('patreon_connect_click')}
					>
						Connect Patreon
					</a>
				{:else}
					<span class="note">Connecting Patreon is not available yet.</span>
				{/if}
			{:else}
				{#if !isSupporter && !reconnect}
					<form method="POST" action="?/recheck" use:enhance={submitting}>
						<button type="submit" class="btn btn-ghost" disabled={busy}>Check again</button>
					</form>
				{/if}
				<form method="POST" action="?/disconnect" use:enhance={submitting}>
					<button type="submit" class="btn btn-quiet" disabled={busy}>Disconnect Patreon</button>
				</form>
			{/if}
		</div>
	</section>
</main>
<Footer />

<style>
	.page-header {
		display: flex;
		flex-direction: column;
		gap: 8px;
		max-width: 68ch;
		padding-bottom: clamp(20px, 3vw, 32px);
	}

	.page-eyebrow,
	.col-label {
		font-family: var(--font-body);
		font-size: 0.75rem;
		font-weight: 500;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		margin: 0;
	}

	.page-eyebrow {
		color: hsl(var(--link));
	}

	.col-label {
		color: hsl(var(--muted-foreground));
	}

	.page-title {
		font-family: var(--font-heading);
		font-size: clamp(1.75rem, 4vw, 2.5rem);
		font-weight: 700;
		line-height: 1.08;
		letter-spacing: -0.02em;
		margin: 0;
	}

	.page-lede,
	.perk-body,
	.note {
		font-family: var(--font-body);
		font-size: 0.9375rem;
		line-height: 1.5;
		color: hsl(var(--muted-foreground));
		margin: 0;
	}

	.perks {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
		border-top: 1px solid hsl(var(--border));
	}

	.perk {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 16px 20px 16px 0;
	}

	.perk-title {
		font-family: var(--font-heading);
		font-size: 1.125rem;
		font-weight: 700;
		margin: 0;
	}

	.status {
		display: flex;
		flex-direction: column;
		gap: 10px;
		margin-top: clamp(16px, 3vw, 28px);
		padding: clamp(16px, 2.4vw, 24px);
		border: 1px solid hsl(var(--border));
		border-radius: 12px;
		background: hsl(var(--card));
	}

	.status-line {
		font-family: var(--font-body);
		font-size: 1rem;
		font-weight: 500;
		color: hsl(var(--foreground));
		margin: 0;
	}

	.note--error {
		color: hsl(var(--destructive));
	}

	.badge-setting {
		display: flex;
		align-items: center;
		gap: 4px 12px;
		flex-wrap: wrap;
	}

	.actions {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
		padding-top: 6px;
	}

	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 44px;
		padding: 10px 16px;
		border: 1px solid transparent;
		border-radius: 6px;
		font-family: var(--font-body);
		font-size: 0.875rem;
		font-weight: 500;
		text-decoration: none;
		cursor: pointer;
		background: transparent;
		color: hsl(var(--foreground));
	}

	.btn-primary {
		background: hsl(var(--primary));
		color: hsl(var(--primary-foreground));
	}

	.btn-primary:hover {
		background: hsl(var(--primary) / 0.9);
	}

	.btn-ghost {
		border-color: hsl(var(--border));
	}

	.btn-ghost:hover:not(:disabled) {
		border-color: hsl(var(--foreground));
	}

	.btn-quiet {
		color: hsl(var(--muted-foreground));
		font-size: 0.8125rem;
	}

	.btn-quiet:hover:not(:disabled) {
		color: hsl(var(--foreground));
	}

	.btn:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	.btn:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}
</style>
