<script lang="ts">
	import { untrack } from 'svelte';
	import { invalidate } from '$app/navigation';
	import { signIn } from '@auth/sveltekit/client';
	import LogIn from '@lucide/svelte/icons/log-in';
	import Link from '@lucide/svelte/icons/link';
	import Check from '@lucide/svelte/icons/check';
	import Lock from '@lucide/svelte/icons/lock';
	import Globe from '@lucide/svelte/icons/globe';
	import Shield from '@lucide/svelte/icons/shield';
	import { Button } from '$lib/components/ui/button';
	import SEO from '../../../components/seo.svelte';
	import Footer from '../../../components/layout/footer.svelte';
	import ScoreColor from '../../../components/scoreColor.svelte';
	import SupporterBadge from '../../../components/supporterBadge.svelte';
	import GradientFigure from '../../../components/gradient/gradientFigure.svelte';
	import GradientLights from '../../../components/gradient/gradientLights.svelte';
	import { FULL_BAR_CHARACTERS, gradientBar } from '$lib/calculations/gradient';
	import { gradientView, points } from '$lib/calculations/gradientView';
	import { shortHash } from '$lib/calculations/shortHash';
	import { profileSeo } from '$lib/data/seoCopy';
	import { SITE_ORIGIN } from '$lib/seo';
	import { currentScoreTiers } from '$lib/ui/scoreTiers.svelte';
	import { classColorVar } from '$lib/ui/classColors';
	import { accountChanged } from '$lib/account/accountStore.svelte';
	import { isBotUserAgent } from '$lib/bots';
	import { logClientError } from '$lib/clientLog';
	import { track } from '$lib/analytics/client';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	/** Refresh calls in a row; each looks up a batch of characters. */
	const MAX_REFRESH_CALLS = 8;

	const profile = $derived(data.profile);
	const signedIn = $derived(Boolean(data.session?.user));
	const tagName = $derived(profile.battletag.split('#')[0]);
	const tagNumber = $derived(profile.battletag.split('#')[1] ?? '');

	const whole = (n: number) => Math.round(n).toLocaleString('en-US');
	const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

	const bar = $derived(gradientBar(currentScoreTiers()));
	const scored = $derived(profile.characters.filter((c) => c.score !== null));
	const unscored = $derived(profile.characters.filter((c) => c.score === null));
	// Whole scores, as the page shows them.
	const scores = $derived(scored.map((c) => Math.round(c.score ?? 0)));
	const view = $derived(bar ? gradientView(bar, scores) : null);
	const main = $derived(profile.characters.find((c) => c.href === profile.main) ?? null);

	// Scores a visit finds out of date are looked up again, a batch at a time.
	let checking = $state(false);
	/** False until the first refresh starts: a page that came with characters to check is about to. */
	let started = $state(false);
	const lookingUp = $derived(checking || (!started && profile.due > 0));
	let left = $state(0);
	let failed = $state(0);
	let refreshFailed = $state(false);
	let now = $state(Date.now());
	/** Bumped to stop a running refresh when another profile opens or the page is left. */
	let refreshRun = 0;

	async function refresh(battletag: string, due: number) {
		const run = ++refreshRun;
		checking = true;
		started = true;
		refreshFailed = false;
		failed = 0;
		left = due;
		try {
			for (let call = 0; call < MAX_REFRESH_CALLS; call++) {
				const response = await fetch('/api/profile/refresh', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ battletag })
				});
				if (run !== refreshRun) return;
				if (!response.ok) throw new Error(`profile refresh ${response.status}`);
				const progress = (await response.json()) as {
					updated: number;
					failed: number;
					remaining: number;
				};
				if (run !== refreshRun) return;
				failed += progress.failed;
				left = progress.remaining;
				if (progress.updated > 0) await invalidate('app:profile');
				if (run !== refreshRun) return;
				if (progress.remaining === 0 || progress.updated + progress.failed === 0) break;
			}
		} catch (error) {
			if (run !== refreshRun) return;
			refreshFailed = true;
			logClientError('profile', 'score refresh failed', error);
		} finally {
			if (run === refreshRun) {
				now = Date.now();
				checking = false;
			}
		}
	}

	// Runs again only when another profile opens: reloads keep the same address.
	const address = $derived(profile.path);
	$effect(() => {
		void address;
		untrack(() => {
			started = false;
			refreshFailed = false;
			failed = 0;
			copied = false;
			saveFailed = false;
			if (profile.due > 0 && !isBotUserAgent(navigator.userAgent)) {
				void refresh(profile.battletag, profile.due);
			} else {
				// Nothing to look up, or a crawler: the scores stay as they came.
				started = true;
			}
		});
		return () => {
			refreshRun++;
			checking = false;
		};
	});

	function ago(date: Date): string {
		const minutes = Math.floor((now - new Date(date).getTime()) / 60_000);
		if (minutes < 1) return 'just now';
		if (minutes < 60) return `${count(minutes, 'minute', 'minutes')} ago`;
		const hours = Math.floor(minutes / 60);
		if (hours < 48) return `${count(hours, 'hour', 'hours')} ago`;
		return `${Math.floor(hours / 24)} days ago`;
	}

	// The owner's switch between private and public.
	let saving = $state(false);
	let saveFailed = $state(false);

	async function setPublic(makePublic: boolean) {
		if (saving) return;
		saving = true;
		saveFailed = false;
		try {
			const response = await fetch('/api/account/profile', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ public: makePublic })
			});
			if (!response.ok) throw new Error(`profile visibility ${response.status}`);
			track('profile_visibility', makePublic ? 'public' : 'private');
			accountChanged();
			await invalidate('app:profile');
		} catch (error) {
			saveFailed = true;
			logClientError('profile', 'visibility change failed', error);
		} finally {
			saving = false;
		}
	}

	let copied = $state(false);
	let copiedTimer: ReturnType<typeof setTimeout> | undefined;

	async function copyLink() {
		try {
			await navigator.clipboard.writeText(window.location.origin + profile.path);
			copied = true;
			clearTimeout(copiedTimer);
			copiedTimer = setTimeout(() => (copied = false), 2000);
			track('share_link', 'profile');
		} catch (error) {
			logClientError('profile', 'copy link failed', error);
		}
	}

	const summary = $derived.by(() => {
		const total = profile.characters.length;
		const all = count(total, 'max-level character', 'max-level characters');
		if (total === 0) return all;
		if (scored.length === total) {
			return total === 1
				? `${all} with a Mythic+ score this season`
				: `${all}, all with a Mythic+ score this season`;
		}
		return scored.length === 0
			? `${all}, none with a Mythic+ score this season yet`
			: `${all}, ${scored.length} with a Mythic+ score this season`;
	});

	const gradientNote = $derived.by(() => {
		if (!view) return '';
		if (scored.length === 0) {
			return lookingUp
				? 'The characters are being looked up.'
				: 'No character has a Mythic+ score this season yet.';
		}
		return `${count(view.lighting, 'character lights', 'characters light')} the bar. A full bar takes ${FULL_BAR_CHARACTERS}.`;
	});

	const figureLabel = $derived(
		view
			? `Gradient score ${points(view.score)} of 100. ` +
					`${count(view.lighting, 'character lights', 'characters light')} part of the colour bar.`
			: ''
	);

	const others = $derived(
		unscored.map((character) => ({
			character,
			note: character.checked ? 'No Mythic+ score this season' : 'Not looked up on Battle.net yet'
		}))
	);

	/** The link preview shows the gradient; a new gradient gets a new image address. */
	const cardVersion = $derived(
		shortHash(`${profile.characters.length}:${scores.join(',')}:${profile.main ?? ''}`)
	);
	const seo = $derived(
		profileSeo({
			battletag: profile.battletag,
			characters: profile.characters.length,
			highest: scores[0] ?? null,
			gradient: view && scored.length ? points(view.score) : null
		})
	);
</script>

<SEO
	title={seo.title}
	description={seo.description}
	image={profile.public ? `${SITE_ORIGIN}${profile.path}/card.png?v=${cardVersion}` : undefined}
	imageSize={profile.public ? { width: 1200, height: 630 } : undefined}
	robots="noindex"
/>

<main class="container mx-auto max-w-5xl px-4 py-8">
	<header class="page-header">
		<p class="page-eyebrow">Player profile</p>
		<h1 class="page-title">
			<span class="tag"
				>{tagName}{#if tagNumber}<span class="tag-number">#{tagNumber}</span>{/if}</span
			>
			{#if profile.supporter}<SupporterBadge href="/support" />{/if}
		</h1>
		<p class="page-lede">
			{summary}.{#if main}
				{' '}Main:
				<a class="main-link" href={main.href} style:color={classColorVar(main.className)}
					>{main.name}</a
				>.{/if}
		</p>
	</header>

	{#if profile.owner}
		<section class="owner" aria-labelledby="owner-heading">
			<div class="owner-text">
				<h2 class="owner-title" id="owner-heading">
					{#if profile.public}
						<Globe size={16} aria-hidden="true" /> Your profile is public
					{:else}
						<Lock size={16} aria-hidden="true" /> Only you can see this page
					{/if}
				</h2>
				<p class="owner-body">
					{#if profile.public}
						Anyone with the link sees your BattleTag, your max-level characters with their scores
						and your gradient. Your gradient also shows next to your characters on their guild
						pages.
					{:else}
						Make it public to share it. Anyone with the link then sees your BattleTag, your
						max-level characters with their scores and your gradient, and your gradient shows next
						to your characters on their guild pages.
					{/if}
					{#if profile.hiddenCount > 0}
						{count(profile.hiddenCount, 'character is', 'characters are')} left out because you hid
						{profile.hiddenCount === 1 ? 'its page' : 'their pages'}.
					{/if}
				</p>
				{#if saveFailed}
					<p class="owner-body" role="alert">That didn't save. Try again in a moment.</p>
				{/if}
			</div>
			<div class="owner-actions">
				{#if profile.public}
					<Button onclick={copyLink}>
						{#if copied}
							<Check class="mr-2 h-4 w-4" /> Link copied
						{:else}
							<Link class="mr-2 h-4 w-4" /> Copy link
						{/if}
					</Button>
					<Button variant="outline" onclick={() => setPublic(false)} disabled={saving}>
						{saving ? 'Saving…' : 'Make it private'}
					</Button>
				{:else}
					<Button onclick={() => setPublic(true)} disabled={saving}>
						{saving ? 'Saving…' : 'Make my profile public'}
					</Button>
				{/if}
			</div>
		</section>
	{/if}

	<section class="section" aria-labelledby="gradient-heading">
		<div class="section-head">
			<h2 class="section-title" id="gradient-heading">Gradient</h2>
			<a class="text-btn" href="/gradient">How a gradient is scored</a>
		</div>
		{#if bar && view}
			<div class="score-line">
				<p class="score">
					<span class="score-value">{points(view.score)}</span>
					<span class="score-of">of 100</span>
				</p>
				<p class="score-note">{gradientNote}</p>
			</div>
			<GradientFigure {bar} {view} names={scored.map((c) => c.name)} label={figureLabel} />
		{:else}
			<p class="notice">The score colours can't be loaded right now. Reload in a moment.</p>
		{/if}
		<p class="status" aria-live="polite">
			{#if lookingUp}
				Asking Battle.net for the characters' scores{checking && left > 0
					? `: ${count(left, 'character', 'characters')} to go`
					: ''}…
			{:else if refreshFailed}
				Battle.net didn't answer, so some scores may be out of date.
			{:else if failed > 0}
				Battle.net didn't answer for {count(failed, 'character', 'characters')}. The page asks again
				later.
			{:else if profile.checkedAt}
				Scores from Battle.net, checked {ago(profile.checkedAt)}. Colours are Raider.IO's for the
				current season.
			{/if}
		</p>
	</section>

	<section class="section" aria-labelledby="characters-heading">
		<div class="section-head">
			<h2 class="section-title" id="characters-heading">Characters</h2>
			{#if profile.owner}
				<a class="text-btn" href="/gradient">What adds the most to your gradient</a>
			{/if}
		</div>
		{#if profile.characters.length === 0}
			<p class="body">
				{#if profile.owner}
					There are no max-level characters on your account yet. They are read from Battle.net when
					you sign in; <a class="inline-link" href="/profile#characters"
						>refresh them on your account page</a
					> if you just levelled one.
				{:else}
					There are no max-level characters on this account.
				{/if}
			</p>
		{:else if view}
			<GradientLights characters={scored} {view} all {others} />
		{:else}
			<ul class="plain-list">
				{#each profile.characters as character (character.href)}
					<li>
						<a href={character.href} style:color={classColorVar(character.className)}
							>{character.name}</a
						>
						<span class="muted">{character.realmName} · {character.region.toUpperCase()}</span>
						{#if character.score !== null}
							<ScoreColor score={character.score}>{whole(character.score)}</ScoreColor>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</section>

	{#if profile.guilds.length}
		<section class="section" aria-labelledby="guilds-heading">
			<h2 class="section-title" id="guilds-heading">Guilds</h2>
			<ul class="cards">
				{#each profile.guilds as guild (guild.href)}
					<li>
						<a class="card" href={guild.href}>
							<span class="card-name"
								><Shield size={14} class="card-icon" aria-hidden="true" />{guild.name}</span
							>
							<span class="card-detail">{guild.realmName} · {guild.region.toUpperCase()}</span>
							<span class="card-detail">{count(guild.characters, 'character', 'characters')}</span>
						</a>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if !profile.owner}
		<section class="section" aria-labelledby="own-heading">
			<h2 class="section-title" id="own-heading">Make your own</h2>
			{#if signedIn}
				<p class="body">
					Your characters make a gradient too. <a class="inline-link" href="/gradient"
						>See yours on Gradient Grinder</a
					>, or find
					<a class="inline-link" href="/profile#public-profile">your own profile</a> on your account
					page.
				</p>
			{:else}
				<p class="body">
					Sign in with Battle.net and you get a profile like this one from your own characters. It
					is public unless you make it private.
				</p>
				<div class="cta">
					<Button
						onclick={() => {
							track('sign_in_click', 'public-profile');
							void signIn('battlenet');
						}}
					>
						<LogIn class="mr-2 h-4 w-4" />
						Sign in with Battle.net
					</Button>
				</div>
			{/if}
		</section>
	{/if}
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
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px 12px;
		font-family: var(--font-heading);
		font-size: clamp(1.75rem, 4vw, 2.5rem);
		font-weight: 700;
		line-height: 1.1;
		letter-spacing: -0.02em;
		color: hsl(var(--foreground));
		margin: 0;
	}

	.tag {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.tag-number {
		font-weight: 500;
		color: hsl(var(--muted-foreground));
	}

	.page-lede,
	.body {
		font-family: var(--font-body);
		font-size: 0.9375rem;
		line-height: 1.6;
		color: hsl(var(--muted-foreground));
		margin: 0;
		max-width: 72ch;
	}

	.main-link {
		font-weight: 700;
		text-decoration: none;
	}

	.main-link:hover {
		text-decoration: underline;
	}

	.owner {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 14px 24px;
		margin-bottom: clamp(20px, 3vw, 32px);
		padding: 14px 16px;
		border: 1px solid hsl(var(--border));
		border-radius: 10px;
		background: hsl(var(--secondary));
	}

	.owner-text {
		flex: 1 1 320px;
		min-width: 0;
	}

	.owner-title {
		display: flex;
		align-items: center;
		gap: 8px;
		font-family: var(--font-heading);
		font-size: 1rem;
		font-weight: 700;
		margin: 0 0 4px;
	}

	.owner-body {
		font-family: var(--font-body);
		font-size: 0.875rem;
		line-height: 1.55;
		color: hsl(var(--muted-foreground));
		margin: 0;
		max-width: 68ch;
	}

	.owner-body + .owner-body {
		margin-top: 6px;
		color: hsl(var(--foreground));
	}

	.owner-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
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

	.text-btn {
		font-family: var(--font-body);
		font-size: 0.875rem;
		font-weight: 600;
		color: hsl(var(--link));
		text-decoration: none;
	}

	.text-btn:hover {
		text-decoration: underline;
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
	.status {
		font-family: var(--font-body);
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
		font-size: 0.8125rem;
	}

	.plain-list {
		list-style: none;
		margin: 0;
		padding: 0;
		font-family: var(--font-body);
		font-size: 0.9375rem;
	}

	.plain-list li {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 4px 10px;
		padding: 8px 0;
		border-bottom: 1px solid hsl(var(--border));
	}

	.plain-list a {
		font-family: var(--font-heading);
		font-weight: 700;
		text-decoration: none;
	}

	.plain-list a:hover {
		text-decoration: underline;
	}

	.muted {
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}

	.cards {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 230px), 1fr));
		gap: 8px;
	}

	.card {
		display: flex;
		flex-direction: column;
		gap: 2px;
		height: 100%;
		padding: 10px 14px;
		border: 1px solid hsl(var(--border));
		border-radius: 8px;
		background: hsl(var(--card));
		color: hsl(var(--foreground));
		text-decoration: none;
		transition: border-color 150ms cubic-bezier(0.25, 1, 0.5, 1);
	}

	.card:hover {
		border-color: hsl(var(--foreground));
	}

	.card:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	.card-name {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		font-family: var(--font-heading);
		font-size: 1rem;
		font-weight: 700;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.card :global(.card-icon) {
		flex: 0 0 auto;
		color: hsl(var(--muted-foreground));
	}

	.card-detail {
		font-family: var(--font-body);
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.cta {
		margin-top: 12px;
	}

	.inline-link {
		color: hsl(var(--link));
		font-weight: 600;
		text-decoration: underline;
		text-underline-offset: 3px;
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

	@media (prefers-reduced-motion: reduce) {
		.card {
			transition: none;
		}
	}
</style>
