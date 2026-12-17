<script lang="ts">
	import { enhance } from '$app/forms';
	import { signIn } from '@auth/sveltekit/client';
	import SEO from '../../../components/seo.svelte';
	import Footer from '../../../components/layout/footer.svelte';
	import { DISCORD_URL } from '$lib/data/addons';
	import { track } from '$lib/analytics/client';
	import type { ActionData, PageData } from './$types';

	interface Props {
		data: PageData;
		form: ActionData;
	}

	let { data, form }: Props = $props();
	let busy = $state(false);

	async function signInToLink() {
		track('sign_in_click', 'discord_link');
		busy = true;
		try {
			await signIn('battlenet');
		} catch {
			busy = false;
		}
	}
</script>

<SEO
	title="Link Discord | Mr. Mythical"
	description="Link your Discord account to your Mr. Mythical account."
	robots="noindex"
/>

<main class="container mx-auto px-4 py-8">
	<section class="link-card">
		<p class="eyebrow">Discord</p>
		{#if form?.linked}
			<h1 class="title">Discord linked.</h1>
			<p class="body">
				Run <code>/goals</code> in Discord to see your saved goals. After each weekly reset the bot
				sends you a direct message with the next keys for any goal you haven't reached yet, if it
				shares a server with you and may message you; <code>/remind</code> turns that off.
			</p>
			<a class="btn btn-primary" href="/rating-calculator">Set a score goal</a>
		{:else if data.status === 'ready'}
			<h1 class="title">Link {data.discordUsername}?</h1>
			<p class="body">
				This lets the Mr. Mythical bot show your saved score goals to this Discord account and
				message it after weekly resets about goals you haven't reached. Only confirm if you ran
				<code>/link</code> yourself.
			</p>
			{#if form?.message}<p class="error" role="alert">{form.message}</p>{/if}
			<form
				method="POST"
				use:enhance={() => {
					busy = true;
					return async ({ update }) => {
						await update();
						busy = false;
					};
				}}
			>
				<button type="submit" class="btn btn-primary" disabled={busy}>
					{busy ? 'Linking…' : 'Link Discord account'}
				</button>
			</form>
		{:else if data.status === 'signin'}
			<h1 class="title">Sign in to link {data.discordUsername}.</h1>
			<p class="body">Sign in with Battle.net, then confirm the link on this page.</p>
			<button type="button" class="btn btn-primary" onclick={signInToLink} disabled={busy}>
				{busy ? 'Redirecting to Battle.net…' : 'Sign in with Battle.net'}
			</button>
		{:else if data.status === 'error'}
			<h1 class="title">Something went wrong.</h1>
			<p class="body">Reload this page in a moment.</p>
		{:else if data.status === 'malformed'}
			<h1 class="title">This link is not complete.</h1>
			<p class="body">
				Open the whole link the bot sent you, or run <code>/link</code> again in the
				<a class="inline-link" href={DISCORD_URL} target="_blank" rel="noopener noreferrer"
					>Mr. Mythical Discord</a
				> to get a new one.
			</p>
		{:else}
			<h1 class="title">This link has expired.</h1>
			<p class="body">
				Links last 15 minutes. Run <code>/link</code> again in the
				<a class="inline-link" href={DISCORD_URL} target="_blank" rel="noopener noreferrer"
					>Mr. Mythical Discord</a
				> to get a new one.
			</p>
		{/if}
	</section>
</main>
<Footer />

<style>
	.link-card {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 12px;
		max-width: 56ch;
		margin-block: clamp(24px, 6vw, 72px);
		padding: clamp(20px, 3vw, 32px);
		border: 1px solid hsl(var(--border));
		border-radius: 12px;
		background: hsl(var(--card));
	}

	.eyebrow {
		font-family: var(--font-body);
		font-size: 0.75rem;
		font-weight: 500;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: hsl(var(--link));
		margin: 0;
	}

	.title {
		font-family: var(--font-heading);
		font-size: clamp(1.5rem, 3.5vw, 2rem);
		font-weight: 700;
		line-height: 1.1;
		letter-spacing: -0.02em;
		margin: 0;
	}

	.body,
	.error {
		font-family: var(--font-body);
		font-size: 0.9375rem;
		line-height: 1.5;
		color: hsl(var(--muted-foreground));
		margin: 0;
	}

	.error {
		color: hsl(var(--destructive));
	}

	code {
		font-size: 0.875em;
		padding: 1px 5px;
		border-radius: 4px;
		background: hsl(var(--muted));
		color: hsl(var(--foreground));
	}

	.inline-link {
		color: hsl(var(--link));
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 44px;
		margin-top: 4px;
		padding: 10px 16px;
		border: 1px solid transparent;
		border-radius: 6px;
		font-family: var(--font-body);
		font-size: 0.875rem;
		font-weight: 500;
		text-decoration: none;
		cursor: pointer;
	}

	.btn-primary {
		background: hsl(var(--primary));
		color: hsl(var(--primary-foreground));
	}

	.btn-primary:hover:not(:disabled) {
		background: hsl(var(--primary) / 0.9);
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
