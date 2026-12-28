<script lang="ts">
	/**
	 * The gradient of the account a character is on, as one line of the
	 * character's page: the bar, its score, how many characters make it and the
	 * account's main. Shown when the character's player signed in here and did
	 * not make their profile private; to that player alone when they did.
	 *
	 * The page comes with the scores the site has. When some of the account's
	 * characters are due a Battle.net check, the line asks for it and redraws.
	 */
	import { untrack } from 'svelte';
	import LinkIcon from '@lucide/svelte/icons/link';
	import Check from '@lucide/svelte/icons/check';
	import { characterPath, gradientSharePath } from '$lib/calculations/characterProfile';
	import { track } from '$lib/analytics/client';
	import GradientMini from '../gradient/gradientMini.svelte';
	import { barGradient, gradientBar } from '$lib/calculations/gradient';
	import { gradientShape, points } from '$lib/calculations/gradientView';
	import type { CharacterAccount } from '$lib/calculations/publicProfile';
	import { currentScoreTiers } from '$lib/ui/scoreTiers.svelte';
	import { classColorVar } from '$lib/ui/classColors';
	import { isBotUserAgent } from '$lib/bots';
	import { logClientError } from '$lib/clientLog';

	interface Props {
		account: CharacterAccount;
		/** The character whose page this is, with its name as Battle.net spells it. */
		character: { region: string; realm: string; name: string };
	}

	let { account, character }: Props = $props();

	/** Refresh calls in a row; each looks up a batch of characters. */
	const MAX_REFRESH_CALLS = 4;

	// What the page came with, until a refresh brings something newer.
	let shown = $derived(account);
	let checking = $state(false);
	/** Bumped to stop a running refresh when another character opens or the page is left. */
	let refreshRun = 0;

	const bar = $derived(gradientBar(currentScoreTiers()));
	const shape = $derived(bar && shown.scores.length ? gradientShape(bar, shown.scores) : null);
	const score = $derived(shape ? points(shape.score) : '');
	/** An account with one character to show: this one, which needs no word about a main. */
	const alone = $derived(shown.characters === 1);

	let copied = $state(false);
	let copiedTimer: ReturnType<typeof setTimeout> | undefined;
	/** A link the browser would not copy, shown to copy by hand. */
	let uncopied = $state<string | null>(null);
	/**
	 * Read out by screen readers. The region is always on the page, and only its
	 * text changes: a live region added with its text already in it is often
	 * not announced.
	 */
	const status = $derived(
		copied ? 'Link copied.' : checking ? "Checking this account's characters on Battle.net…" : ''
	);

	/** The owner's link to this page whose preview is the gradient. */
	async function copyShareLink() {
		const path = gradientSharePath(
			characterPath(character.region, character.realm, character.name)
		);
		const url = `${window.location.origin}${path}`;
		uncopied = null;
		try {
			await navigator.clipboard.writeText(url);
			copied = true;
			clearTimeout(copiedTimer);
			copiedTimer = setTimeout(() => (copied = false), 2000);
			track('share_link', 'gradient_character');
		} catch (error) {
			uncopied = url;
			logClientError('accountGradient', 'copy link failed', error);
		}
	}

	async function refresh(target: Props['character']) {
		const run = ++refreshRun;
		checking = true;
		try {
			for (let call = 0; call < MAX_REFRESH_CALLS; call++) {
				const response = await fetch('/api/gradient/refresh', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify(target)
				});
				if (run !== refreshRun) return;
				// The profile was made private in the meantime: what is shown stays until the next visit.
				if (response.status === 404) return;
				if (!response.ok) throw new Error(`gradient refresh ${response.status}`);
				const progress = (await response.json()) as {
					updated: number;
					failed: number;
					remaining: number;
					account: CharacterAccount;
				};
				if (run !== refreshRun) return;
				shown = progress.account;
				if (progress.remaining === 0 || progress.updated + progress.failed === 0) return;
			}
		} catch (error) {
			if (run === refreshRun) logClientError('accountGradient', 'refresh failed', error);
		} finally {
			if (run === refreshRun) checking = false;
		}
	}

	// Runs again only when another character opens: reloads keep the same address.
	const address = $derived(`${character.region}/${character.realm}/${character.name}`);
	$effect(() => {
		void address;
		untrack(() => {
			if (account.due > 0 && !isBotUserAgent(navigator.userAgent)) {
				void refresh({ region: character.region, realm: character.realm, name: character.name });
			}
		});
		return () => {
			refreshRun++;
			checking = false;
		};
	});
</script>

{#if bar && shape}
	<section class="account" aria-label="Account gradient" style:--gradient-scale={barGradient(bar)}>
		<span class="label">Gradient</span>
		<div class="body">
			<p class="line">
				<a
					class="bar-link"
					href="/gradient"
					title="How a gradient is scored"
					aria-label={`Gradient score ${score} of 100. How a gradient is scored.`}
				>
					<GradientMini parts={shape.parts} />
				</a>
				<span class="score tabular"><strong>{score}</strong> of 100</span>
				<span class="facts">
					{#if alone}
						from the only max-level character on this account
					{:else}
						from {shown.characters === 2 ? 'both' : `all ${shown.characters}`} max-level characters on
						this account{#if shown.isMain}, with this one as the main{:else}. Main:
							<a
								class="main"
								href={shown.main.href}
								style={`--class-color: ${classColorVar(shown.main.className, 'currentColor')};`}
							>
								{shown.main.name}
							</a>{/if}
					{/if}
				</span>
			</p>
			{#if shown.owner}
				<p class="own">
					{#if shown.public}
						This is on the page of each of your max-level characters.
						<button type="button" class="text-link share" onclick={copyShareLink}>
							{#if copied}
								<Check size={13} aria-hidden="true" /> Link copied
							{:else}
								<LinkIcon size={13} aria-hidden="true" /> Copy a link to share it
							{/if}
						</button>
					{:else}
						Only you see this: your profile is private.
					{/if}
					<a class="text-link" href="/profile#public-profile">Profile settings</a>
				</p>
				{#if uncopied}
					<p class="own" role="status">
						The browser would not copy it. The link: <a class="text-link" href={uncopied}>
							{uncopied}
						</a>
					</p>
				{/if}
			{/if}
			{#if checking}
				<p class="own" aria-hidden="true">Checking this account's characters on Battle.net…</p>
			{/if}
			<p class="sr-only" role="status" aria-live="polite">{status}</p>
		</div>
	</section>
{/if}

<style>
	/* Laid out like the rows of the tracking section under it. */
	.account {
		display: grid;
		grid-template-columns: 96px minmax(0, 1fr);
		gap: 16px;
		align-items: center;
		padding: 16px 0;
		border-bottom: 1px solid hsl(var(--border));
		font-size: 0.9375rem;
	}

	.label {
		font-size: 0.75rem;
		font-weight: 500;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: hsl(var(--muted-foreground));
	}

	.body {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}

	.line {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px 14px;
		margin: 0;
	}

	.bar-link {
		display: inline-flex;
		border-radius: 5px;
		--gradient-mini-width: 240px;
		--gradient-mini-height: 12px;
	}

	.score {
		white-space: nowrap;
		color: hsl(var(--muted-foreground));
	}

	.score strong {
		font-family: var(--font-heading);
		font-size: 1.125rem;
		font-weight: 700;
		color: hsl(var(--foreground));
	}

	.facts,
	.own {
		color: hsl(var(--muted-foreground));
	}

	.own {
		margin: 0;
		font-size: 0.8125rem;
	}

	/* The main's name in its class colour (app.css darkens the light-mode shades). */
	.main {
		font-weight: 600;
		color: var(--class-color, inherit);
		text-decoration: none;
	}

	.main:hover {
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.text-link {
		color: hsl(var(--link));
		font-weight: 500;
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.share {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		margin: 0 8px 0 4px;
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		cursor: pointer;
	}

	.bar-link:focus-visible,
	.main:focus-visible,
	.text-link:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	@media (max-width: 560px) {
		.account {
			grid-template-columns: 1fr;
			gap: 4px;
		}

		.bar-link {
			width: 100%;
			--gradient-mini-width: 100%;
		}
	}
</style>
