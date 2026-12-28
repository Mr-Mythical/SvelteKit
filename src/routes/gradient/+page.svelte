<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { invalidate } from '$app/navigation';
	import { page } from '$app/state';
	import { signIn } from '$lib/auth/client';
	import LogIn from '@lucide/svelte/icons/log-in';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Link from '@lucide/svelte/icons/link';
	import Check from '@lucide/svelte/icons/check';
	import { Button } from '$lib/components/ui/button';
	import SEO from '../../components/seo.svelte';
	import Footer from '../../components/layout/footer.svelte';
	import ScoreColor from '../../components/scoreColor.svelte';
	import GradientFigure from '../../components/gradient/gradientFigure.svelte';
	import GradientLights from '../../components/gradient/gradientLights.svelte';
	import GradientMini from '../../components/gradient/gradientMini.svelte';
	import { classColorVar } from '$lib/ui/classColors';
	import { PAGE_SEO } from '$lib/data/seoCopy';
	import {
		FULL_BAR_CHARACTERS,
		TOP_WORTH,
		barGradient,
		gradientBar,
		ladder
	} from '$lib/calculations/gradient';
	import {
		gainPoints,
		gradientShape,
		gradientView,
		parseScores,
		points,
		scoresText,
		type GradientView
	} from '$lib/calculations/gradientView';
	import { currentScoreTiers } from '$lib/ui/scoreTiers.svelte';
	import { accountChanged } from '$lib/account/accountStore.svelte';
	import { gradientSharePath } from '$lib/calculations/characterProfile';
	import { LEADERBOARD_SIZE } from '$lib/calculations/gradientLeaderboard';
	import { logClientError } from '$lib/clientLog';
	import { track } from '$lib/analytics/client';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	/** Shown in the try-it field until the visitor types, when there are no scores of their own. */
	const EXAMPLE = '3250, 2900, 2880, 2400, 1900';
	/** Refresh calls in a row; each looks up a batch of characters. */
	const MAX_REFRESH_CALLS = 8;

	const bar = $derived(gradientBar(currentScoreTiers()));
	const signedIn = $derived(Boolean(data.session?.user));
	const account = $derived(data.account);

	const whole = (n: number) => Math.round(n).toLocaleString('en-US');
	const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

	// --- The account's own gradient.
	// A character whose page the player hid is left out, as everywhere the gradient is shown.
	const shownCharacters = $derived(account?.characters.filter((c) => !c.hidden) ?? []);
	const hiddenCharacters = $derived(account?.characters.filter((c) => c.hidden) ?? []);
	const scored = $derived(shownCharacters.filter((c) => c.score !== null));
	const unscored = $derived(shownCharacters.filter((c) => c.score === null));
	const noScore = $derived(unscored.filter((c) => c.checked));
	const notChecked = $derived(unscored.filter((c) => !c.checked));
	// Whole scores, as the page shows them and as a link carries them.
	const ownScores = $derived(scored.map((c) => Math.round(c.score ?? 0)));
	const ownView = $derived(bar && scored.length ? gradientView(bar, ownScores) : null);
	/**
	 * How many of the characters light something. They are the highest ones:
	 * once the bar under them is used up, nothing is left for the rest.
	 */
	const lighting = $derived(ownView?.lighting ?? 0);
	const emptyView = $derived(bar ? gradientView(bar, []) : null);

	let checking = $state(false);
	/** False until the first refresh starts: a page that came with characters to check is about to. */
	let started = $state(false);
	const lookingUp = $derived(checking || (!started && (account?.due ?? 0) > 0));
	let left = $state(0);
	let failed = $state(0);
	let refreshFailed = $state(false);
	/** The player asked for a refresh and nothing was old enough to look up again. */
	let nothingDue = $state(false);
	let now = $state(Date.now());

	async function refresh(asked: boolean) {
		if (checking) return;
		checking = true;
		started = true;
		refreshFailed = false;
		nothingDue = false;
		failed = 0;
		left = untrack(() => account?.due ?? 0);
		let updated = 0;
		try {
			for (let call = 0; call < MAX_REFRESH_CALLS; call++) {
				const response = await fetch('/api/account/scores', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ asked })
				});
				if (!response.ok) throw new Error(`score refresh ${response.status}`);
				const progress = (await response.json()) as {
					updated: number;
					failed: number;
					remaining: number;
				};
				updated += progress.updated;
				failed += progress.failed;
				left = progress.remaining;
				if (progress.updated > 0) await invalidate('app:gradient');
				if (progress.remaining === 0 || progress.updated + progress.failed === 0) break;
			}
			if (asked && updated === 0 && failed === 0) nothingDue = true;
		} catch (error) {
			refreshFailed = true;
			logClientError('gradient', 'score refresh failed', error);
		} finally {
			// Also after a later batch failed: the scores that did change reach the
			// header menu, /profile and /week.
			if (updated > 0) accountChanged();
			now = Date.now();
			checking = false;
		}
	}

	onMount(() => {
		if (account && account.due > 0) void refresh(false);
	});

	function ago(date: Date): string {
		const minutes = Math.floor((now - date.getTime()) / 60_000);
		if (minutes < 1) return 'just now';
		if (minutes < 60) return `${count(minutes, 'minute', 'minutes')} ago`;
		const hours = Math.floor(minutes / 60);
		if (hours < 48) return `${count(hours, 'hour', 'hours')} ago`;
		return `${Math.floor(hours / 24)} days ago`;
	}

	// --- Any scores: the try-it field. It holds a link's scores, else it follows
	// the account, until someone types. Opening another link starts it over.
	const linkedText = $derived(data.linked);
	let typed = $derived<string | null>(linkedText);
	const linked = $derived(linkedText !== null);
	const followed = $derived(scored.length ? scoresText(ownScores) : EXAMPLE);
	const tryText = $derived(typed ?? followed);
	const tryScores = $derived(parseScores(tryText));
	const tryView = $derived(bar ? gradientView(bar, tryScores) : null);
	/** Signed in and nothing typed: the field holds the account's own scores, shown above. */
	const following = $derived(typed === null && scored.length > 0);
	const tryNote = $derived.by(() => {
		if (!tryView || !tryScores.length) return 'Type at least one score.';
		const lights = `${count(tryView.lighting, 'character lights', 'characters light')} the bar.`;
		if (!ownView) return `${lights} A full bar takes ${FULL_BAR_CHARACTERS}.`;
		const change = Math.round((tryView.score - ownView.score) * 1000) / 10;
		if (change === 0) return `${lights} The same as your gradient.`;
		return `${lights} ${change > 0 ? '+' : '−'}${Math.abs(change).toFixed(1)} against your gradient.`;
	});

	let copied = $state<'own' | 'try' | null>(null);
	let copiedTimer: ReturnType<typeof setTimeout> | undefined;
	/** A link the browser would not copy, shown to copy by hand. */
	let uncopied = $state<{ which: 'own' | 'try'; url: string } | null>(null);

	async function copyLink(which: 'own' | 'try', path: string) {
		const url = `${page.url.origin}${path}`;
		uncopied = null;
		try {
			await navigator.clipboard.writeText(url);
			copied = which;
			clearTimeout(copiedTimer);
			copiedTimer = setTimeout(() => (copied = null), 2000);
			track('share_link', which === 'own' ? 'gradient_character' : 'gradient');
		} catch (error) {
			uncopied = { which, url };
			logClientError('gradient', 'copy link failed', error);
		}
	}

	function figureLabel(view: GradientView): string {
		return (
			`Gradient score ${points(view.score)} of 100. ` +
			`${count(view.lighting, 'character lights', 'characters light')} part of the colour bar.`
		);
	}

	/** The main whose page shares the gradient: only for a public profile. */
	const share = $derived(data.profile?.public ? data.profile.main : null);

	const steps = $derived(bar ? ladder(bar) : []);
	/** How many times the lowest stretch the highest is worth, from the ladder itself. */
	const topToBottom = $derived.by(() => {
		const worths = steps.map((step) => step.worth).filter((worth) => worth > 0);
		return worths.length ? Math.round(Math.max(...worths) / Math.min(...worths)) : null;
	});

	// --- The leaderboard of public profiles.
	/** Rows shown before "Show all". */
	const LEADERBOARD_SHOWN = 25;
	let showAllLeaders = $state(false);
	const leaders = $derived(
		bar && data.leaderboard
			? data.leaderboard.entries.map((entry) => {
					const shape = gradientShape(bar, entry.scores);
					return { ...entry, score: shape.score, parts: shape.parts };
				})
			: []
	);
	const shownLeaders = $derived(showAllLeaders ? leaders : leaders.slice(0, LEADERBOARD_SHOWN));
	const yourPlace = $derived(leaders.find((entry) => entry.you) ?? null);
	/** The lowest gradient on a full list: what it takes to get on. */
	const lastPlace = $derived(
		leaders.length >= LEADERBOARD_SIZE ? leaders[leaders.length - 1] : null
	);
</script>

<SEO title={PAGE_SEO.gradient.title} description={PAGE_SEO.gradient.description} />

{#snippet scoreLine(view: GradientView, note: string)}
	<div class="score-line">
		<p class="score">
			<span class="score-value">{points(view.score)}</span>
			<span class="score-of">of 100</span>
		</p>
		<p class="score-note">{note}</p>
	</div>
{/snippet}

{#snippet nextSteps(view: GradientView, names: readonly string[] | null)}
	<ul class="steps">
		{#if view.push}
			<li class="step">
				<span class="step-what">
					Push {names ? names[view.push.index] : `the ${whole(view.push.from)} character`}
					{#if names}from {whole(view.push.from)}{/if} to {whole(view.push.to)}
				</span>
				<span class="step-gain">{gainPoints(view.push.gain)}</span>
			</li>
		{/if}
		{#if view.added.some((added) => added.gain >= 0.0005)}
			{#each view.added as added (added.score)}
				<li class="step">
					<span class="step-what">
						Another character at {whole(added.score)}
						<span class="step-detail">{added.label}</span>
					</span>
					<span class="step-gain">{gainPoints(added.gain)}</span>
				</li>
			{/each}
		{:else}
			{@const highest = view.added[view.added.length - 1]}
			<li class="step">
				<span class="step-what">
					Another character at {whole(highest.score)} or below
					<span class="step-detail">every colour up to there is lit</span>
				</span>
				<span class="step-gain">{gainPoints(0)}</span>
			</li>
		{/if}
	</ul>
{/snippet}

{#snippet uncopiedLink(which: 'own' | 'try')}
	{#if uncopied?.which === which}
		<p class="fine-print" role="status">
			The browser would not copy it. The link: <a class="plain-link" href={uncopied.url}>
				{uncopied.url}
			</a>
		</p>
	{/if}
{/snippet}

{#snippet names(label: string, characters: readonly { name: string; href: string }[])}
	{#if characters.length}
		<p class="fine-print">
			{label}:
			{#each characters as character, i (character.href)}{i ? ', ' : ''}<a
					class="plain-link"
					href={character.href}
				>
					{character.name}
				</a>{/each}.
		</p>
	{/if}
{/snippet}

{#snippet ownSection()}
	<section class="section" aria-labelledby="own-heading">
		<div class="section-head">
			<h2 class="section-title" id="own-heading">Your gradient</h2>
			{#if account?.characters.length}
				<button type="button" class="text-btn" onclick={() => refresh(true)} disabled={checking}>
					<RefreshCw size={14} aria-hidden="true" class={checking ? 'spin' : ''} />
					{checking ? 'Asking Battle.net…' : 'Refresh scores'}
				</button>
			{/if}
		</div>

		{#if data.loadFailed}
			<p class="notice" role="alert">Your characters didn't load. Reload the page to try again.</p>
		{:else if account && account.characters.length === 0}
			<p class="body">
				There are no max-level characters on this account yet. They are read from Battle.net when
				you sign in; <a class="inline-link" href="/profile#characters">
					refresh them on your profile
				</a> if you just levelled one.
			</p>
		{:else if account && bar}
			{@const view = ownView ?? emptyView}
			{#if view}
				{@render scoreLine(
					view,
					ownView
						? `${count(view.lighting, 'character lights', 'characters light')} the bar. A full bar takes ${FULL_BAR_CHARACTERS}.`
						: lookingUp
							? 'Your characters are being looked up.'
							: 'None of your characters has a Mythic+ score this season yet.'
				)}
				<GradientFigure {bar} {view} names={scored.map((c) => c.name)} label={figureLabel(view)} />
			{/if}

			<p class="status" aria-live="polite">
				{#if lookingUp}
					Asking Battle.net for your characters' scores{checking && left > 0
						? `: ${count(left, 'character', 'characters')} to go`
						: ''}…
				{:else if refreshFailed}
					Battle.net didn't answer. Try again in a minute.
				{:else if failed > 0}
					Battle.net didn't answer for {count(failed, 'character', 'characters')}. Open the page
					again in a while to try again.
				{:else if nothingDue}
					Every character was looked up in the last five minutes. Battle.net is asked again after
					that.
				{:else if account.checkedAt}
					Scores from Battle.net, checked {ago(account.checkedAt)}.
				{/if}
			</p>

			{#if ownView}
				<GradientLights characters={scored} view={ownView} advice />
				{#if scored.length > lighting}
					<p class="fine-print">
						No colour is left for {count(scored.length - lighting, 'character', 'characters')}: the
						ones above light everything below them.
						{#each scored.slice(lighting) as character, i (character.href)}{i ? ', ' : ''}<a
								class="plain-link"
								href={character.href}
							>
								{character.name}
							</a>&nbsp;<ScoreColor score={character.score}>
								{whole(character.score ?? 0)}
							</ScoreColor>{/each}.
					</p>
				{/if}
			{/if}
			{@render names('No Mythic+ score this season', noScore)}
			{@render names('Page hidden, so left out of your gradient', hiddenCharacters)}
			{#if !lookingUp}
				{@render names('Not looked up on Battle.net yet', notChecked)}
			{/if}

			{#if ownView}
				<h3 class="sub-title">What adds the most</h3>
				{@render nextSteps(
					ownView,
					scored.map((c) => c.name)
				)}
				<p class="fine-print">
					The push shown is the one that adds the most for each point of score. A character under
					another lights the next free colours below, so a push helps most when it frees colours for
					the characters under it.
				</p>
				{#if share}
					<p class="actions">
						<button
							type="button"
							class="text-btn"
							onclick={() => copyLink('own', gradientSharePath(share.href))}
						>
							{#if copied === 'own'}
								<Check size={14} aria-hidden="true" /> Link copied
							{:else}
								<Link size={14} aria-hidden="true" /> Copy a link to share it
							{/if}
						</button>
						<span class="fine-print inline">
							The link opens the page of your main, {share.name}, and its preview shows your
							gradient.
						</span>
					</p>
					{@render uncopiedLink('own')}
				{/if}
				<p class="fine-print">
					The pages of your max-level characters show this gradient too, with a link to your main
					character, unless you made
					<a class="plain-link" href="/profile#public-profile">your profile</a> private.
				</p>
			{/if}
		{:else if account}
			<p class="notice">The score colours can't be loaded right now. Reload in a moment.</p>
		{/if}
	</section>
{/snippet}

{#snippet trySection()}
	<section class="section" aria-labelledby="try-heading">
		<div class="section-head">
			<h2 class="section-title" id="try-heading">
				{linked && typed === linkedText
					? 'The gradient in this link'
					: signedIn
						? 'Try other scores'
						: 'Try it with any scores'}
			</h2>
			{#if typed !== null && !(linked && typed === linkedText && !scored.length)}
				<button type="button" class="text-btn" onclick={() => (typed = null)}>
					{scored.length ? 'Back to my characters' : 'Back to the example'}
				</button>
			{/if}
		</div>
		<p class="section-lede">
			{#if following}
				These are your characters' scores. Change one or add one to see what it does to your
				gradient.
			{:else}
				Type the Mythic+ scores of an account's characters and see the gradient they make.
			{/if}
		</p>
		<div class="field">
			<label for="gradient-scores">Scores, separated by commas</label>
			<input
				id="gradient-scores"
				type="text"
				inputmode="text"
				autocomplete="off"
				spellcheck="false"
				maxlength="400"
				placeholder={EXAMPLE}
				value={tryText}
				oninput={(event) => (typed = event.currentTarget.value)}
			/>
		</div>
		{#if following}
			<!-- The gradient of these scores is the one above. -->
		{:else if bar && tryView}
			{@render scoreLine(tryView, tryNote)}
			<GradientFigure {bar} view={tryView} label={figureLabel(tryView)} />
			{#if tryScores.length}
				<h3 class="sub-title">What adds the most</h3>
				{@render nextSteps(tryView, null)}
				<p class="actions">
					<button
						type="button"
						class="text-btn"
						onclick={() =>
							// Commas are fine in a query as they are, and read better than %2C.
							copyLink('try', `/gradient?scores=${scoresText(tryScores, ',')}`)}
					>
						{#if copied === 'try'}
							<Check size={14} aria-hidden="true" /> Link copied
						{:else}
							<Link size={14} aria-hidden="true" /> Copy a link to this gradient
						{/if}
					</button>
				</p>
				{@render uncopiedLink('try')}
			{/if}
		{:else}
			<p class="notice">The score colours can't be loaded right now. Reload in a moment.</p>
		{/if}
	</section>
{/snippet}

{#snippet leaderboardSection()}
	<section
		class="section"
		aria-labelledby="leaders-heading"
		style:--gradient-scale={bar ? barGradient(bar) : undefined}
	>
		<h2 class="section-title" id="leaders-heading">Leaderboard</h2>
		<p class="fine-print">
			The highest gradients among players who signed in here, each under their main character.
			Private profiles and hidden characters are left out. The list is worked out again every few
			hours.
		</p>
		{#if signedIn}
			<p class="you-line">
				{#if yourPlace}
					You are <strong>#{yourPlace.rank}</strong> with {points(yourPlace.score)}.
				{:else if data.profile && !data.profile.public}
					You are not on the list: your profile is private.
					<a class="plain-link" href="/profile#public-profile">Profile settings</a>
				{:else if data.profile && !data.profile.main}
					You are not on the list: the pages of all your characters are hidden.
					<a class="plain-link" href="/profile#characters">Profile settings</a>
				{:else if ownView}
					Your gradient of {points(ownView.score)} is not on the list yet{#if lastPlace}; the lowest
						on it has {points(lastPlace.score)}{/if}.
				{/if}
			</p>
		{/if}
		{#if leaders.length === 0}
			<p class="notice">No gradients on the list yet.</p>
		{:else}
			<div class="table-wrap">
				<table class="leaders">
					<thead>
						<tr>
							<th class="num" scope="col">#</th>
							<th scope="col">Player</th>
							<th scope="col">Gradient</th>
							<th class="num" scope="col">Scored characters</th>
						</tr>
					</thead>
					<tbody>
						{#each shownLeaders as entry (entry.href)}
							<tr class:you={entry.you}>
								<td class="num rank">{entry.rank}</td>
								<td>
									<a
										class="leader"
										href={entry.href}
										style={`--class-color: ${classColorVar(entry.className, 'currentColor')};`}
									>
										{entry.name}
									</a>{#if entry.you}<span class="you-tag">You</span>{/if}
								</td>
								<td>
									<span class="grad-cell" title={`Gradient score ${points(entry.score)} of 100`}>
										<GradientMini parts={entry.parts} />
										<strong class="tabular">{points(entry.score)}</strong>
									</span>
								</td>
								<td class="num">{entry.scores.length}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			{#if leaders.length > LEADERBOARD_SHOWN}
				<p class="actions">
					<button type="button" class="text-btn" onclick={() => (showAllLeaders = !showAllLeaders)}>
						{showAllLeaders ? `Show the top ${LEADERBOARD_SHOWN}` : `Show all ${leaders.length}`}
					</button>
				</p>
			{/if}
		{/if}
	</section>
{/snippet}

<main class="container mx-auto max-w-5xl px-4 py-8">
	<header class="page-header">
		<p class="page-eyebrow">Gradient Grinder</p>
		<h1 class="page-title">One gradient from all your characters' Mythic+ scores.</h1>
		<p class="page-lede">
			Every character lights a stretch of Raider.IO's score colours, ending at its own colour. Alts
			at different scores light more of the bar, and higher colours count for more. A full bar takes
			{FULL_BAR_CHARACTERS} characters.
		</p>
		{#if !signedIn}
			<div class="cta">
				<Button
					onclick={() => {
						track('sign_in_click', 'gradient');
						void signIn('battlenet');
					}}
				>
					<LogIn class="mr-2 h-4 w-4" />
					Sign in with Battle.net
				</Button>
				<span class="cta-note">and the page builds the gradient from your own characters.</span>
			</div>
		{/if}
	</header>

	{#if signedIn && !linked}
		{@render ownSection()}
		{@render trySection()}
	{:else}
		{@render trySection()}
		{#if signedIn}{@render ownSection()}{/if}
	{/if}

	{#if data.leaderboard}{@render leaderboardSection()}{/if}

	<section class="section" aria-labelledby="rules-heading">
		<h2 class="section-title" id="rules-heading">How a gradient is scored</h2>
		<ol class="rules">
			<li>
				<strong>The bar is Raider.IO's score colours</strong>, laid out so that every visible change
				of colour takes the same room. The pale colours below 2,200 take about a fifth of it.
			</li>
			<li>
				<strong>Each character lights one stretch</strong>, a {FULL_BAR_CHARACTERS}th of the bar,
				ending at its own colour. When a higher character already lit that part, it lights the next
				free part below. Two characters never count for the same colour, and a higher score never
				lowers a gradient.
			</li>
			<li>
				<strong>Higher colours are worth more.</strong> Worth rises evenly along the bar, and the
				top colour counts {TOP_WORTH} times as much as the lowest. The gradient score is the worth of
				everything lit, out of 100 for the whole bar.
			</li>
		</ol>

		{#if bar}
			<h3 class="sub-title">What a full bar takes</h3>
			<p class="section-lede">
				One character at the top of each stretch.{#if topToBottom}
					The highest stretch is worth about {topToBottom} times the lowest.{/if}
			</p>
			<div class="table-wrap">
				<table class="ladder">
					<thead>
						<tr>
							<th scope="col">Stretch</th>
							<th scope="col">Scores</th>
							<th scope="col" class="num">Worth</th>
						</tr>
					</thead>
					<tbody>
						{#each steps as step, i (i)}
							<tr>
								<td>
									<span class="chip">
										<span
											class="swatch"
											style:background-image={barGradient(bar, step.from, step.to)}
										></span>
									</span><span class="sr-only">Stretch {i + 1} of {steps.length}</span>
								</td>
								<td class="range">{whole(step.fromScore)} to {whole(step.toScore)}</td>
								<td class="num worth">{points(step.worth)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
		<p class="fine-print">
			Colours are <a class="plain-link" href="https://raider.io" rel="noopener" target="_blank">
				Raider.IO
			</a>'s for the current season. They move up as the season goes on, so a gradient needs upkeep.
			Scores are Battle.net's.
		</p>
	</section>
</main>

<Footer />

<style>
	.page-header {
		display: flex;
		flex-direction: column;
		gap: 10px;
		max-width: 72ch;
		padding-bottom: clamp(20px, 3vw, 32px);
	}

	.page-eyebrow {
		font-family: var(--font-body);
		font-size: 0.75rem;
		font-weight: 500;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: hsl(var(--link));
		margin: 0;
	}

	.page-title {
		font-family: var(--font-heading);
		font-size: clamp(1.75rem, 4vw, 2.5rem);
		font-weight: 700;
		line-height: 1.1;
		letter-spacing: -0.02em;
		color: hsl(var(--foreground));
		margin: 0;
	}

	.page-lede,
	.section-lede,
	.body {
		font-family: var(--font-body);
		font-size: 0.9375rem;
		line-height: 1.6;
		color: hsl(var(--muted-foreground));
		margin: 0;
		max-width: 72ch;
	}

	.section-lede {
		margin-bottom: 12px;
	}

	.cta {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 10px 12px;
		margin-top: 6px;
	}

	.cta-note {
		font-family: var(--font-body);
		font-size: 0.875rem;
		color: hsl(var(--muted-foreground));
	}

	.section {
		padding: 24px 0;
		border-top: 1px solid hsl(var(--border));
	}

	.section-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
		margin-bottom: 12px;
	}

	.section-title {
		font-family: var(--font-heading);
		font-size: 1.25rem;
		font-weight: 700;
		margin: 0 0 8px;
	}

	.section-head .section-title {
		margin: 0;
	}

	.sub-title {
		font-family: var(--font-heading);
		font-size: 1rem;
		font-weight: 700;
		margin: 24px 0 8px;
	}

	.text-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 0;
		border: 0;
		background: none;
		font-family: var(--font-body);
		font-size: 0.875rem;
		font-weight: 600;
		color: hsl(var(--link));
		text-decoration: none;
		cursor: pointer;
	}

	.text-btn:hover {
		text-decoration: underline;
	}

	.text-btn:disabled {
		cursor: progress;
		opacity: 0.75;
	}

	.text-btn :global(.spin) {
		animation: spin 1s linear infinite;
	}

	.score-line {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 4px 16px;
		margin-bottom: 10px;
	}

	.score {
		display: flex;
		align-items: baseline;
		gap: 8px;
		margin: 0;
	}

	.score-value {
		font-family: var(--font-heading);
		font-size: clamp(2.25rem, 6vw, 3rem);
		font-weight: 700;
		line-height: 1;
		letter-spacing: -0.02em;
		font-variant-numeric: tabular-nums;
	}

	.score-of {
		font-family: var(--font-body);
		font-size: 0.9375rem;
		color: hsl(var(--muted-foreground));
	}

	.score-note,
	.status,
	.fine-print {
		font-family: var(--font-body);
		font-size: 0.8125rem;
		line-height: 1.5;
		color: hsl(var(--muted-foreground));
		margin: 0;
		max-width: 80ch;
	}

	.score-note {
		font-size: 0.875rem;
	}

	.status {
		min-height: 1.5em;
		margin-top: 8px;
	}

	.fine-print {
		margin-top: 10px;
	}

	.fine-print.inline {
		margin: 0;
	}

	.actions {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 6px 14px;
		margin: 14px 0 0;
	}

	.table-wrap {
		margin-top: 16px;
		overflow-x: auto;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-family: var(--font-body);
		font-size: 0.875rem;
	}

	th,
	td {
		padding: 8px 12px;
		text-align: left;
		vertical-align: middle;
		border-bottom: 1px solid hsl(var(--border));
	}

	th:first-child,
	td:first-child {
		padding-left: 0;
	}

	th:last-child,
	td:last-child {
		padding-right: 0;
	}

	thead th {
		font-size: 0.6875rem;
		font-weight: 500;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: hsl(var(--muted-foreground));
		white-space: nowrap;
	}

	.num {
		text-align: right;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.worth {
		font-weight: 700;
	}

	/* The colours are made for a dark background: each swatch brings its own. */
	.chip {
		display: inline-block;
		padding: 3px;
		border-radius: 5px;
		background: hsl(0 60% 3%);
		vertical-align: middle;
	}

	.swatch {
		display: block;
		width: 120px;
		height: 12px;
		border-radius: 3px;
		background-repeat: no-repeat;
	}

	.range {
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.steps {
		list-style: none;
		margin: 0;
		padding: 0;
		max-width: 560px;
	}

	.step {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 16px;
		padding: 8px 0;
		border-bottom: 1px solid hsl(var(--border));
		font-family: var(--font-body);
		font-size: 0.9375rem;
	}

	.step:first-child {
		border-top: 1px solid hsl(var(--border));
	}

	.step-detail {
		margin-left: 6px;
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}

	.step-gain {
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
		max-width: 560px;
		margin-bottom: 18px;
	}

	.field label {
		font-family: var(--font-body);
		font-size: 0.875rem;
		font-weight: 500;
	}

	.field input {
		width: 100%;
		padding: 9px 12px;
		border: 1px solid hsl(var(--input));
		border-radius: 6px;
		background: hsl(var(--card));
		color: hsl(var(--foreground));
		font-family: var(--font-body);
		font-size: 1rem;
		font-variant-numeric: tabular-nums;
	}

	.field input:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 1px;
	}

	.rules {
		margin: 0;
		padding-left: 1.25rem;
		list-style: decimal;
		display: flex;
		flex-direction: column;
		gap: 8px;
		max-width: 72ch;
		font-family: var(--font-body);
		font-size: 0.9375rem;
		line-height: 1.6;
		color: hsl(var(--muted-foreground));
	}

	.rules strong {
		font-weight: 600;
		color: hsl(var(--foreground));
	}

	.ladder {
		max-width: 560px;
	}

	.inline-link,
	.you-line {
		margin: 8px 0 0;
		font-size: 0.9375rem;
	}

	.leaders .rank {
		width: 3ch;
		color: hsl(var(--muted-foreground));
	}

	.leaders tr.you td {
		background: hsl(var(--muted) / 0.5);
	}

	.leader {
		font-weight: 600;
		color: var(--class-color);
		text-decoration: none;
	}

	.leader:hover,
	.leader:focus-visible {
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.you-tag {
		margin-left: 8px;
		padding: 1px 6px;
		border-radius: 4px;
		font-size: 0.6875rem;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		background: hsl(var(--secondary));
	}

	.grad-cell {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		--gradient-mini-width: 160px;
	}

	.plain-link {
		color: hsl(var(--link));
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.inline-link {
		font-weight: 600;
	}

	.notice {
		margin: 0 0 12px;
		padding: 10px 14px;
		border: 1px solid hsl(var(--border));
		border-radius: 8px;
		background: hsl(var(--secondary));
		font-family: var(--font-body);
		font-size: 0.875rem;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.text-btn :global(.spin) {
			animation: none;
		}
	}
</style>
