<script lang="ts">
	import { onMount } from 'svelte';
	import { signOut } from '@auth/sveltekit/client';
	import Shield from '@lucide/svelte/icons/shield';
	import Users from '@lucide/svelte/icons/users';
	import Plus from '@lucide/svelte/icons/plus';
	import LogOut from '@lucide/svelte/icons/log-out';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import UserRound from '@lucide/svelte/icons/user-round';
	import SupporterBadge from '../supporterBadge.svelte';
	import ScoreColor from '../scoreColor.svelte';
	import { classColorVar } from '$lib/ui/classColors';
	import { logClientError } from '$lib/clientLog';
	import {
		account,
		accountChanged,
		forgetAccount,
		loadAccount
	} from '$lib/account/accountStore.svelte';
	import { recentCharacters } from '$lib/stores/recentCharacters';
	import { recentReports } from '$lib/stores/recentReports';

	interface Props {
		battletag: string;
		supporter: boolean;
		/** Called when a link is followed, to close the menu. */
		onnavigate?: () => void;
	}

	let { battletag, supporter, onnavigate }: Props = $props();
	const uid = $props.id();

	const MAX_CHARACTERS = 5;
	const MAX_TEAMS = 4;
	const MAX_GUILDS = 3;

	const summary = $derived(account.summary);
	const characters = $derived(summary?.characters.slice(0, MAX_CHARACTERS) ?? []);
	const teams = $derived(summary?.teams.slice(0, MAX_TEAMS) ?? []);
	const guilds = $derived(summary?.guilds.slice(0, MAX_GUILDS) ?? []);

	let refreshing = $state(false);
	let refreshFailed = $state(false);
	let signingOut = $state(false);

	onMount(() => {
		void loadAccount();
	});

	/** Reads the roster from Battle.net again, for accounts with no characters yet. */
	async function refreshRoster() {
		refreshing = true;
		refreshFailed = false;
		try {
			const response = await fetch('/api/my-wow-characters?refresh=1');
			if (!response.ok) throw new Error(`roster refresh ${response.status}`);
			accountChanged();
			await loadAccount(true);
		} catch (error) {
			refreshFailed = true;
			logClientError('accountPanel', 'roster refresh failed', error);
		} finally {
			refreshing = false;
		}
	}

	async function handleSignOut() {
		signingOut = true;
		try {
			forgetAccount();
			// The recent lists can hold an offline copy in localStorage. Drop it
			// now so the next person on a shared computer never sees it.
			recentCharacters.clear();
			recentReports.clear();
			await signOut();
		} catch (error) {
			logClientError('accountPanel', 'sign out failed', error);
			signingOut = false;
		}
	}

	function score(value: number): string {
		return Math.round(value).toLocaleString('en-US');
	}

	const [tagName, tagNumber] = $derived(battletag.split('#'));
</script>

<div class="account">
	<div class="who">
		<span class="avatar" aria-hidden="true">{tagName.charAt(0).toUpperCase()}</span>
		<div class="who-text">
			<p class="who-name">
				{tagName}{#if tagNumber}<span class="who-number">#{tagNumber}</span>{/if}
			</p>
			{#if supporter}
				<p class="who-note">
					<SupporterBadge size="small" /><span>No ads. Thank you.</span>
				</p>
			{:else}
				<a class="who-note who-note--link" href="/support" onclick={onnavigate}>Go ad-free</a>
			{/if}
		</div>
	</div>

	{#if account.status === 'error' && !summary}
		<div class="section">
			<p class="empty">Couldn't load your characters and teams.</p>
			<button type="button" class="text-btn" onclick={() => loadAccount(true)}>Try again</button>
		</div>
	{:else if !summary}
		<div class="section" aria-busy="true">
			<p class="section-label">Characters</p>
			{#each [0, 1, 2] as row (row)}
				<div class="skeleton"></div>
			{/each}
		</div>
	{:else}
		<section class="section" aria-labelledby="{uid}-characters">
			<p class="section-label" id="{uid}-characters">Characters</p>
			{#if characters.length}
				<ul class="rows">
					{#each characters as character (character.href)}
						<li>
							<a class="row" href={character.href} onclick={onnavigate}>
								<span
									class="dot"
									style:background={classColorVar(
										character.className,
										'hsl(var(--muted-foreground))'
									)}
									aria-hidden="true"
								></span>
								<span class="row-main">
									<span class="row-name" style:color={classColorVar(character.className)}
										>{character.name}</span
									>
									<span class="row-detail"
										>{character.realmName} · {character.region.toUpperCase()}</span
									>
								</span>
								{#if character.score}
									<span class="row-score"
										><ScoreColor score={character.score}>{score(character.score)}</ScoreColor></span
									>
								{:else}
									<span class="row-level">Level {character.level}</span>
								{/if}
							</a>
						</li>
					{/each}
				</ul>
				{#if summary.characters.length > characters.length}
					<a class="more" href="/profile#characters" onclick={onnavigate}>
						All {summary.characters.length} characters
					</a>
				{/if}
			{:else}
				<p class="empty">No characters yet. We read them from Battle.net when you sign in.</p>
				<button type="button" class="text-btn" onclick={refreshRoster} disabled={refreshing}>
					<RefreshCw size={13} aria-hidden="true" class={refreshing ? 'spin' : ''} />
					{refreshing ? 'Loading from Battle.net…' : 'Load from Battle.net'}
				</button>
				{#if refreshFailed}
					<p class="empty" role="alert">Battle.net didn't answer. Try again in a moment.</p>
				{/if}
			{/if}
		</section>

		<section class="section" aria-labelledby="{uid}-teams">
			<div class="section-head">
				<p class="section-label" id="{uid}-teams">Teams</p>
				<a class="section-action" href="/team" onclick={onnavigate}>
					<Plus size={13} aria-hidden="true" /> New team
				</a>
			</div>
			{#if teams.length}
				<ul class="rows">
					{#each teams as team (team.code)}
						<li>
							<a class="row" href={team.path} onclick={onnavigate}>
								<Users size={14} class="row-icon" aria-hidden="true" />
								<span class="row-main">
									<span class="row-name">{team.name}</span>
									<span class="row-detail">
										{team.members.length}
										{team.members.length === 1 ? 'player' : 'players'}{team.level
											? ` · +${team.level}`
											: ''}
									</span>
								</span>
							</a>
						</li>
					{/each}
				</ul>
				{#if summary.teams.length > teams.length}
					<a class="more" href="/team" onclick={onnavigate}>All {summary.teams.length} teams</a>
				{/if}
			{:else}
				<p class="empty">Save a group in the team planner to keep its link all season.</p>
			{/if}
		</section>

		<section class="section" aria-labelledby="{uid}-guilds">
			<p class="section-label" id="{uid}-guilds">Guilds</p>
			{#if guilds.length}
				<ul class="rows">
					{#each guilds as guild (guild.href)}
						<li>
							<a class="row" href={guild.href} onclick={onnavigate}>
								<Shield size={14} class="row-icon" aria-hidden="true" />
								<span class="row-main">
									<span class="row-name">{guild.name}</span>
									<span class="row-detail">{guild.realmName} · {guild.region.toUpperCase()}</span>
								</span>
							</a>
						</li>
					{/each}
				</ul>
				{#if summary.guilds.length > guilds.length}
					<a class="more" href="/profile#guilds" onclick={onnavigate}>
						All {summary.guilds.length} guilds
					</a>
				{/if}
			{:else}
				<p class="empty">Your characters' guilds show up here.</p>
			{/if}
		</section>
	{/if}

	<div class="foot">
		<a class="foot-link" href="/profile" onclick={onnavigate}>
			<UserRound size={14} aria-hidden="true" /> Your profile
		</a>
		<button type="button" class="foot-link" onclick={handleSignOut} disabled={signingOut}>
			<LogOut size={14} aria-hidden="true" />
			{signingOut ? 'Signing out…' : 'Sign out'}
		</button>
	</div>
</div>

<style>
	.account {
		display: flex;
		flex-direction: column;
		font-family: var(--font-body);
		color: hsl(var(--foreground));
	}

	.who {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 6px 8px 12px;
		border-bottom: 1px solid hsl(var(--border));
	}

	.avatar {
		flex: 0 0 auto;
		width: 34px;
		height: 34px;
		border-radius: 50%;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-weight: 700;
		color: hsl(var(--background));
		background: hsl(var(--link));
	}

	.who-text {
		min-width: 0;
	}

	.who-name {
		margin: 0;
		font-weight: 700;
		font-size: 0.95rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.who-number {
		font-weight: 500;
		color: hsl(var(--muted-foreground));
	}

	.who-note {
		margin: 2px 0 0;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: 0.75rem;
		color: hsl(var(--muted-foreground));
	}

	.who-note--link {
		color: hsl(var(--link));
		font-weight: 600;
		text-decoration: none;
	}

	.who-note--link:hover {
		text-decoration: underline;
	}

	.section {
		padding: 10px 0 6px;
		border-bottom: 1px solid hsl(var(--border));
	}

	.section-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.section-label {
		margin: 0 8px 4px;
		font-size: 0.7rem;
		font-weight: 600;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: hsl(var(--muted-foreground));
	}

	.section-action {
		margin: 0 8px 4px;
		display: inline-flex;
		align-items: center;
		gap: 3px;
		font-size: 0.75rem;
		font-weight: 600;
		color: hsl(var(--link));
		text-decoration: none;
	}

	.section-action:hover {
		text-decoration: underline;
	}

	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.row {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 6px 8px;
		border-radius: 6px;
		color: inherit;
		text-decoration: none;
	}

	.row:hover,
	.row:focus-visible {
		background: hsl(var(--secondary));
	}

	/* The tint alone is too faint to find, so keyboard focus gets the ring too. */
	.row:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: -2px;
	}

	.dot {
		flex: 0 0 9px;
		height: 9px;
		margin: 0 2px;
		border-radius: 50%;
	}

	.row :global(.row-icon) {
		flex: 0 0 14px;
		color: hsl(var(--muted-foreground));
	}

	.row-main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}

	.row-name {
		font-weight: 600;
		font-size: 0.875rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.row-detail {
		font-size: 0.75rem;
		color: hsl(var(--muted-foreground));
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.row-score {
		font-size: 0.85rem;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}

	.row-level {
		font-size: 0.75rem;
		color: hsl(var(--muted-foreground));
	}

	.more {
		display: inline-block;
		margin: 2px 8px 0;
		font-size: 0.75rem;
		font-weight: 600;
		color: hsl(var(--link));
		text-decoration: none;
	}

	.more:hover {
		text-decoration: underline;
	}

	.empty {
		margin: 0 8px 4px;
		font-size: 0.8rem;
		color: hsl(var(--muted-foreground));
	}

	.text-btn {
		margin: 2px 8px 4px;
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		font-size: 0.8rem;
		font-weight: 600;
		color: hsl(var(--link));
		cursor: pointer;
	}

	.text-btn:disabled {
		cursor: progress;
		opacity: 0.75;
	}

	.text-btn :global(.spin) {
		animation: spin 1s linear infinite;
	}

	.skeleton {
		height: 30px;
		margin: 4px 8px;
		border-radius: 6px;
		background: hsl(var(--secondary));
		animation: pulse 1.4s ease-in-out infinite;
	}

	.foot {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		padding: 8px 0 0;
	}

	.foot-link {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 8px;
		border: 0;
		border-radius: 6px;
		background: none;
		font: inherit;
		font-size: 0.85rem;
		font-weight: 600;
		color: hsl(var(--foreground));
		text-decoration: none;
		cursor: pointer;
	}

	.foot-link:hover,
	.foot-link:focus-visible {
		background: hsl(var(--secondary));
	}

	.foot-link:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: -2px;
	}

	.foot-link:disabled {
		cursor: progress;
		opacity: 0.75;
	}

	/* Touch screens: rows big enough to tap. */
	@media (pointer: coarse) {
		.row {
			min-height: 44px;
		}
	}

	@keyframes pulse {
		50% {
			opacity: 0.5;
		}
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.skeleton,
		.text-btn :global(.spin) {
			animation: none;
		}
	}
</style>
