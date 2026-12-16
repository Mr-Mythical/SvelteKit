<script lang="ts">
	import { tick } from 'svelte';
	import { invalidate } from '$app/navigation';
	import { signIn, signOut } from '@auth/sveltekit/client';
	import type { Session } from '@auth/core/types';
	import LogIn from '@lucide/svelte/icons/log-in';
	import LogOut from '@lucide/svelte/icons/log-out';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Shield from '@lucide/svelte/icons/shield';
	import Users from '@lucide/svelte/icons/users';
	import Plus from '@lucide/svelte/icons/plus';
	import { Button } from '$lib/components/ui/button';
	import SEO from '../../components/seo.svelte';
	import Footer from '../../components/layout/footer.svelte';
	import ScoreColor from '../../components/scoreColor.svelte';
	import { PAGE_SEO } from '$lib/data/seoCopy';
	import { DISCORD_URL } from '$lib/data/addons';
	import { classColorVar } from '$lib/ui/classColors';
	import { memberKey } from '$lib/calculations/teamPlan';
	import { logClientError } from '$lib/clientLog';
	import { track } from '$lib/analytics/client';
	import { accountChanged, forgetAccount } from '$lib/account/accountStore.svelte';
	import type { PageData } from './$types';

	type AppSession = Session & { user?: { battletag?: string } & NonNullable<Session['user']> };

	let { data }: { data: PageData } = $props();

	const session = $derived(data.session as AppSession | null | undefined);
	const battletag = $derived(session?.user?.battletag ?? session?.user?.name ?? '');
	const tagName = $derived(battletag.split('#')[0]);
	const tagNumber = $derived(battletag.split('#')[1] ?? '');
	const account = $derived(data.account);

	let refreshing = $state(false);
	let refreshFailed = $state(false);
	let signingOut = $state(false);

	async function refreshRoster() {
		refreshing = true;
		refreshFailed = false;
		try {
			const response = await fetch('/api/my-wow-characters?refresh=1');
			if (!response.ok) throw new Error(`roster refresh ${response.status}`);
			accountChanged();
			await invalidate('app:account');
		} catch (error) {
			refreshFailed = true;
			logClientError('profile', 'roster refresh failed', error);
		} finally {
			refreshing = false;
		}
	}

	async function handleSignOut() {
		signingOut = true;
		try {
			forgetAccount();
			await signOut({ redirectTo: '/' });
		} catch (error) {
			logClientError('profile', 'sign out failed', error);
			signingOut = false;
		}
	}

	// The public profile: the account's main character, public unless the player makes it private.
	let savingVisibility = $state(false);
	let visibilityFailed = $state(false);
	let savingMain = $state(false);
	let mainFailed = $state(false);

	const characterKeys = $derived(
		(account?.characters ?? []).map((c) => ({
			key: memberKey({ region: c.region, realm: c.realm, name: c.name }),
			character: c
		}))
	);
	/** The main the player picked, when it is still one of their characters. */
	const pickedMain = $derived(
		characterKeys.find(({ key }) => key === account?.profile?.picked) ?? null
	);

	async function setPublic(makePublic: boolean) {
		if (savingVisibility) return;
		savingVisibility = true;
		visibilityFailed = false;
		try {
			const response = await fetch('/api/account/profile', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ public: makePublic })
			});
			if (!response.ok) throw new Error(`profile visibility ${response.status}`);
			track('profile_visibility', makePublic ? 'public' : 'private');
			accountChanged();
			await invalidate('app:account');
		} catch (error) {
			visibilityFailed = true;
			logClientError('profile', 'visibility change failed', error);
		} finally {
			savingVisibility = false;
		}
	}

	/*
	 * Picking a main only changes the list; the Save button stores it. Arrow keys
	 * on a closed list fire `change` at every step in Chrome and Firefox on
	 * Windows and Linux, so saving on change stored each character passed on the
	 * way, and disabling the list while it saved threw the keyboard focus out.
	 */
	let mainSelect = $state<HTMLSelectElement | null>(null);
	/** The `region:realm:name` picked in the list and not saved yet; '' is the highest score. */
	let mainChoice = $state<string | null>(null);
	const savedMain = $derived(pickedMain?.key ?? '');
	const mainPending = $derived(mainChoice !== null && mainChoice !== savedMain);

	async function saveMain(event: MouseEvent) {
		if (savingMain || mainChoice === null) return;
		const key = mainChoice;
		// Read now: currentTarget is cleared once the click has been handled.
		const button = event.currentTarget;
		let refocus = false;
		savingMain = true;
		mainFailed = false;
		try {
			const response = await fetch('/api/account/main', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ character: key || null })
			});
			if (!response.ok) throw new Error(`main ${response.status}`);
			accountChanged();
			await invalidate('app:account');
			// The list shows the saved main again and the button goes. If the focus
			// is still on the button it would fall to the page, so it goes back to
			// the list; if the visitor moved on while it saved, it stays there.
			if (mainChoice === key) {
				refocus = document.activeElement === button;
				mainChoice = null;
			}
		} catch (error) {
			// The unsaved pick stays in the list next to the button, to try again.
			mainFailed = true;
			logClientError('profile', 'main change failed', error);
		} finally {
			savingMain = false;
		}
		if (refocus) {
			await tick();
			mainSelect?.focus();
		}
	}

	function score(value: number): string {
		return Math.round(value).toLocaleString('en-US');
	}

	function players(count: number): string {
		return `${count} ${count === 1 ? 'player' : 'players'}`;
	}
</script>

<SEO title={PAGE_SEO.profile.title} description={PAGE_SEO.profile.description} robots="noindex" />

<main class="container mx-auto max-w-5xl px-4 py-8">
	{#if !session?.user}
		<header class="page-header">
			<p class="page-eyebrow">Your profile</p>
			<h1 class="page-title">Your characters, teams and guilds in one place.</h1>
			<p class="page-lede">
				Sign in with Battle.net to see your characters with their Mythic+ scores, the teams you
				saved and your guilds. They are also one click away in the menu at the top of every page.
				Signing in also puts the gradient of your account on your characters' pages, with your main
				character as your public profile. You can make it private here.
			</p>
			<div>
				<Button
					onclick={() => {
						track('sign_in_click', 'profile');
						void signIn('battlenet');
					}}
				>
					<LogIn class="mr-2 h-4 w-4" />
					Sign in with Battle.net
				</Button>
			</div>
		</header>
	{:else}
		<header class="page-header">
			<p class="page-eyebrow">Your profile</p>
			<h1 class="page-title">
				{tagName}{#if tagNumber}<span class="tag-number">#{tagNumber}</span>{/if}
			</h1>
			<p class="page-lede">
				Your characters, saved teams and guilds. The same list opens from your name at the top of
				every page.
			</p>
		</header>

		{#if data.loadFailed}
			<p class="notice" role="alert">Your account didn't load. Reload the page to try again.</p>
		{/if}

		{#if account}
			{#if account.profile}
				{@const own = account.profile}
				<section class="section" id="public-profile" aria-labelledby="public-profile-heading">
					<div class="section-head">
						<h2 class="section-title" id="public-profile-heading">Public profile</h2>
						{#if own.main}
							<a class="text-btn" href={own.main.href}>Open {own.main.name}'s page</a>
						{/if}
					</div>
					<p class="body">
						{#if own.public && !own.main}
							None of your max-level characters has a page others can see, so nothing is shown yet.
							The first one that does becomes your public profile: your characters' pages then show
							the gradient of your account and name it as your main. Your BattleTag is not shown
							anywhere.
						{:else if own.public}
							Your main character is your public profile. The page of each of your max-level
							characters shows the gradient of your whole account and names your main, guild pages
							list you under it, and a high enough gradient puts you on the Gradient Grinder
							leaderboard under it. The same ranking, up to 2,000 accounts with their scored
							characters, goes into the data of the Mr. Mythical addons, updated once a day. Your
							BattleTag is not shown anywhere. Characters whose page you hid stay out of it.
						{:else}
							Your profile is private. Your characters' pages show no gradient and don't name your
							main, and guild pages and the Gradient Grinder leaderboard don't list you. The daily
							update of the Mr. Mythical addons' data leaves you out from the next one on; copies
							players already downloaded keep the old data until they update. Make it public to show
							the gradient of your account on your characters' pages. Your BattleTag is not shown
							either way.
						{/if}
					</p>
					{#if characterKeys.length > 0}
						<div class="main-field" aria-busy={savingMain}>
							<label for="main-character">Main character</label>
							<div class="main-row">
								<select
									id="main-character"
									bind:this={mainSelect}
									value={mainChoice ?? savedMain}
									onchange={(event) => (mainChoice = event.currentTarget.value)}
								>
									<option value="">Highest score</option>
									{#each characterKeys as { key, character } (key)}
										<option value={key}
											>{character.name} · {character.realmName}{character.score
												? ` · ${score(character.score)}`
												: ''}</option
										>
									{/each}
								</select>
								{#if mainPending || savingMain}
									<!-- aria-disabled, not disabled: a disabled button loses the keyboard focus. -->
									<Button variant="outline" onclick={saveMain} aria-disabled={savingMain}>
										{savingMain ? 'Saving…' : 'Save main'}
									</Button>
								{/if}
							</div>
						</div>
						{#if own.main && pickedMain && pickedMain.key !== own.main.key}
							<p class="field-note">
								{pickedMain.character.name}'s page is hidden, so {own.main.name} stands in as your main
								for others.
							</p>
						{:else if own.main && !pickedMain}
							<p class="field-note">
								{own.main.name} is your main now, as your highest score.
							</p>
						{/if}
					{/if}
					{#if mainFailed}
						<p class="notice notice--below" role="alert">
							Your main couldn't be changed. Try again in a moment.
						</p>
					{/if}
					{#if visibilityFailed}
						<p class="notice notice--below" role="alert">
							That didn't save. Try again in a moment.
						</p>
					{/if}
					<div class="profile-actions">
						{#if own.public}
							<Button
								variant="outline"
								onclick={() => setPublic(false)}
								disabled={savingVisibility}
							>
								{savingVisibility ? 'Saving…' : 'Make it private'}
							</Button>
						{:else}
							<Button onclick={() => setPublic(true)} disabled={savingVisibility}>
								{savingVisibility ? 'Saving…' : 'Make my profile public'}
							</Button>
						{/if}
					</div>
				</section>
			{/if}

			<section class="section" id="characters" aria-labelledby="characters-heading">
				<div class="section-head">
					<h2 class="section-title" id="characters-heading">Characters</h2>
					<button type="button" class="text-btn" onclick={refreshRoster} disabled={refreshing}>
						<RefreshCw size={14} aria-hidden="true" class={refreshing ? 'spin' : ''} />
						{refreshing ? 'Reading Battle.net…' : 'Refresh from Battle.net'}
					</button>
				</div>
				{#if refreshFailed}
					<p class="notice" role="alert">Battle.net didn't answer. Try again in a minute.</p>
				{/if}
				{#if account.characters.length}
					<ul class="cards">
						{#each account.characters as character (character.href)}
							<li>
								<a class="card" href={character.href}>
									<span class="card-top">
										<span class="card-name" style:color={classColorVar(character.className)}
											>{character.name}</span
										>
										{#if character.score}
											<span class="card-score"
												><ScoreColor score={character.score}>{score(character.score)}</ScoreColor
												></span
											>
										{/if}
									</span>
									<span class="card-detail"
										>{character.realmName} · {character.region.toUpperCase()}</span
									>
									<span class="card-detail">
										{[character.className, `Level ${character.level}`].filter(Boolean).join(' · ')}
									</span>
								</a>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="empty">
						No characters yet. They are read from Battle.net when you sign in; refresh if you just
						made one.
					</p>
				{/if}
			</section>

			<section class="section" id="teams" aria-labelledby="teams-heading">
				<div class="section-head">
					<h2 class="section-title" id="teams-heading">Saved teams</h2>
					<a class="text-btn" href="/team"><Plus size={14} aria-hidden="true" /> New team</a>
				</div>
				{#if account.teams.length}
					<ul class="cards">
						{#each account.teams as team (team.code)}
							<li>
								<a class="card" href={team.path}>
									<span class="card-top">
										<span class="card-name"
											><Users size={14} class="card-icon" aria-hidden="true" />{team.name}</span
										>
									</span>
									<span class="card-detail">
										{players(team.members.length)}{team.level ? ` · +${team.level}` : ''}
									</span>
									<span class="card-detail">mrmythical.com{team.path}</span>
								</a>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="empty">
						Save a group in the <a class="inline-link" href="/team">team planner</a> and it gets a short
						link that stays the same all season.
					</p>
				{/if}
			</section>

			<section class="section" id="guilds" aria-labelledby="guilds-heading">
				<div class="section-head">
					<h2 class="section-title" id="guilds-heading">Guilds</h2>
					<a class="text-btn" href="/guild">Look up a guild</a>
				</div>
				{#if account.guilds.length}
					<ul class="cards">
						{#each account.guilds as guild (guild.href)}
							<li>
								<a class="card" href={guild.href}>
									<span class="card-top">
										<span class="card-name"
											><Shield size={14} class="card-icon" aria-hidden="true" />{guild.name}</span
										>
									</span>
									<span class="card-detail">{guild.realmName} · {guild.region.toUpperCase()}</span>
									<span class="card-detail">{guild.characters} of your characters</span>
								</a>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="empty">None of your characters are in a guild yet.</p>
				{/if}
			</section>

			<section class="section" id="discord" aria-labelledby="discord-heading">
				<h2 class="section-title" id="discord-heading">Discord</h2>
				{#if account.discordLinked}
					<p class="body">
						Your Discord account is linked. Run <code>/goals</code> to see your score goals, and you
						get your plan by message at each weekly reset (<code>/remind</code> turns that off).
					</p>
				{:else}
					<p class="body">
						Run <code>/link</code> with the Mr. Mythical bot and open the link it sends while signed
						in here. Then <code>/goals</code> shows your score goals in Discord.
					</p>
				{/if}
				<p class="links">
					<a class="inline-link" href={DISCORD_URL} target="_blank" rel="noopener noreferrer"
						>Join the Mr. Mythical Discord</a
					>
					{#if data.discordInstallUrl}
						·
						<a
							class="inline-link"
							href={data.discordInstallUrl}
							target="_blank"
							rel="noopener noreferrer">Add the bot to your server</a
						>
					{/if}
				</p>
			</section>
		{/if}

		<section class="section" id="support" aria-labelledby="support-heading">
			<h2 class="section-title" id="support-heading">Supporter</h2>
			{#if data.supporter}
				<p class="body">
					Thanks for supporting the site. You see no ads while signed in, and your characters show a
					supporter badge unless you hide it on the support page.
				</p>
				<p class="links"><a class="inline-link" href="/support">Manage on the support page</a></p>
			{:else}
				<p class="body">
					Every tool is free. Supporters on Patreon keep it that way and browse without ads.
				</p>
				<p class="links"><a class="inline-link" href="/support">Go ad-free</a></p>
			{/if}
		</section>

		<div class="signout">
			<Button variant="outline" onclick={handleSignOut} disabled={signingOut}>
				<LogOut class="mr-2 h-4 w-4" />
				{signingOut ? 'Signing out…' : 'Sign out'}
			</Button>
		</div>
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
		font-family: var(--font-heading);
		font-size: clamp(1.75rem, 4vw, 2.5rem);
		font-weight: 700;
		line-height: 1.1;
		letter-spacing: -0.02em;
		color: hsl(var(--foreground));
		margin: 0;
	}

	.tag-number {
		font-weight: 500;
		color: hsl(var(--muted-foreground));
	}

	.page-lede {
		font-family: var(--font-body);
		font-size: 0.9375rem;
		line-height: 1.6;
		color: hsl(var(--muted-foreground));
		margin: 0;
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

	.card-top {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 8px;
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

	.card-score {
		font-family: var(--font-body);
		font-size: 0.9rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}

	.card-detail {
		font-family: var(--font-body);
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.empty,
	.body {
		font-family: var(--font-body);
		font-size: 0.9375rem;
		line-height: 1.6;
		color: hsl(var(--muted-foreground));
		margin: 0;
		max-width: 72ch;
	}

	.profile-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 12px;
	}

	.main-field {
		display: flex;
		flex-direction: column;
		gap: 4px;
		margin-top: 14px;
		font-family: var(--font-body);
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}

	.main-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}

	.main-field select {
		max-width: min(100%, 24rem);
		min-height: 40px;
		padding: 6px 10px;
		border: 1px solid hsl(var(--border));
		border-radius: 6px;
		background: hsl(var(--background));
		color: hsl(var(--foreground));
		font: inherit;
		font-size: 0.9375rem;
	}

	.main-field select:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	.field-note {
		margin: 6px 0 0;
		font-family: var(--font-body);
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}

	.notice--below {
		margin: 12px 0 0;
	}

	.links {
		margin: 8px 0 0;
		font-family: var(--font-body);
		font-size: 0.9375rem;
		color: hsl(var(--muted-foreground));
	}

	.inline-link {
		color: hsl(var(--link));
		font-weight: 600;
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	code {
		font-size: 0.875em;
		padding: 1px 5px;
		border-radius: 4px;
		background: hsl(var(--secondary));
		color: hsl(var(--foreground));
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

	.signout {
		padding: 24px 0 8px;
		border-top: 1px solid hsl(var(--border));
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.card {
			transition: none;
		}

		.text-btn :global(.spin) {
			animation: none;
		}
	}
</style>
