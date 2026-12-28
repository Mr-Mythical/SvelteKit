<script lang="ts">
	import { untrack } from 'svelte';
	import { invalidate } from '$app/navigation';
	import { Toaster, toast } from 'svelte-sonner';
	import { signIn } from '$lib/auth/client';
	import LinkIcon from '@lucide/svelte/icons/link';
	import LogIn from '@lucide/svelte/icons/log-in';
	import SEO from '../../../../../components/seo.svelte';
	import Footer from '../../../../../components/layout/footer.svelte';
	import SupporterBadge from '../../../../../components/supporterBadge.svelte';
	import ScoreColor from '../../../../../components/scoreColor.svelte';
	import GradientMini from '../../../../../components/gradient/gradientMini.svelte';
	import { barGradient, gradientBar } from '$lib/calculations/gradient';
	import { gradientShape, points } from '$lib/calculations/gradientView';
	import type { GuildPlayer } from '$lib/calculations/guildPlayers';
	import { classColorVar } from '$lib/ui/classColors';
	import { longDate, regionTimeZone } from '$lib/ui/dates';
	import { currentScoreTiers } from '$lib/ui/scoreTiers.svelte';
	import { track } from '$lib/analytics/client';
	import { logClientError } from '$lib/clientLog';
	import { isBotUserAgent } from '$lib/bots';
	import type { GuildKey } from '$lib/calculations/guildView';

	let { data } = $props();

	const guild = $derived(data.guild);
	const view = $derived(data.view);
	const supporters = $derived(new Set(data.supporters));
	const regionLabel = $derived(data.key.region.toUpperCase());
	const factionLabel = $derived(
		guild.faction === 'HORDE' ? 'Horde' : guild.faction === 'ALLIANCE' ? 'Alliance' : null
	);

	const BOARD_TOP = 25;
	const PLAYERS_TOP = 25;
	/** Characters named under a player's main; the rest are counted. */
	const HERE_SHOWN = 6;
	/** Refresh calls per visit: 20 members each, enough for a very large guild. */
	const MAX_ROUNDS = 60;
	/**
	 * While members are looked up, the page data is read again after the first
	 * batch, then at most this often, and once at the end. Every read loads the
	 * whole roster, so a large guild is not read again after each batch of 20.
	 */
	const RELOAD_EVERY_MS = 10_000;

	let showAll = $state(false);
	let showAllPlayers = $state(false);
	const board = $derived(showAll ? view.leaderboard : view.leaderboard.slice(0, BOARD_TOP));
	const weekTotal = $derived(
		Math.round(view.leaderboard.reduce((sum, e) => sum + (e.weekGain ?? 0), 0))
	);
	const waiting = $derived(view.maxLevelCount - view.leaderboard.length - view.unscored.length);

	// The players behind the members: every account that signed in, unless its profile is
	// private. Each goes by their main character.
	interface PlayerRow extends GuildPlayer {
		/** Their characters in this guild other than the main. */
		others: GuildPlayer['here'];
		/** The main is one of this guild's members. */
		mainHere: boolean;
		/** The gradient score as a share, or null while the colours are missing. */
		gradient: number | null;
		/** Lit parts of the player's bar. */
		parts: [number, number][];
		/** Score their characters in this guild gained this week. */
		weekGain: number;
	}

	const signedIn = $derived(Boolean(data.session?.user));
	const bar = $derived(gradientBar(currentScoreTiers()));
	/** Every small bar draws on this one scale, set once on the page. */
	const scale = $derived(bar ? barGradient(bar) : null);
	const players = $derived.by(() => {
		const gains = new Map(view.leaderboard.map((entry) => [entry.key, entry.weekGain ?? 0]));
		const rows: PlayerRow[] = data.players.map((player) => {
			const shape = bar ? gradientShape(bar, player.scores) : null;
			const others = player.here.filter((c) => c.key !== player.main.key);
			return {
				...player,
				others,
				mainHere: others.length < player.here.length,
				gradient: shape?.score ?? null,
				parts: shape?.parts ?? [],
				weekGain: player.here.reduce((sum, c) => sum + (gains.get(c.key) ?? 0), 0)
			};
		});
		// Best gradient first. Without the colours, the order they came in stays.
		return bar ? rows.sort((a, b) => (b.gradient ?? 0) - (a.gradient ?? 0)) : rows;
	});
	const shownPlayers = $derived(showAllPlayers ? players : players.slice(0, PLAYERS_TOP));
	/** The player of each member that has one, by the member's key. */
	const playerOf = $derived.by(() => {
		// Built fresh on each run and never changed afterwards, so a plain Map is enough.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const byMember = new Map<string, PlayerRow>();
		if (!bar) return byMember;
		for (const player of players) {
			for (const character of player.here) byMember.set(character.key, player);
		}
		return byMember;
	});

	function gradientLabel(player: PlayerRow): string {
		return `Gradient of ${player.main.name}'s account: ${points(player.gradient ?? 0)} of 100`;
	}

	function startSignIn() {
		track('sign_in_click', 'guild_players');
		void signIn('battlenet');
	}

	/** Gains count from the reset, or from when the guild was first opened here. */
	const gainsSince = $derived.by(() => {
		const reset = new Date(data.weekStart);
		const first = new Date(guild.firstSeenAt);
		return first > reset ? { date: first, firstVisit: true } : { date: reset, firstVisit: false };
	});

	// Dates in British order and in the guild's region time zone: the zone is
	// fixed, so the server and every browser write the same day and the text
	// does not change when the page hydrates. A region's own zone, not UTC,
	// because KR and TW reset at 23:00 UTC on Wednesday, which is Thursday
	// morning for their players.
	const timeZone = $derived(regionTimeZone(data.key.region));

	function dayLabel(date: Date): string {
		return longDate(date, timeZone);
	}

	/** For a gain that counts from a later first check than the reset. */
	function sinceLabel(date: Date): string {
		const day = new Date(date).toLocaleDateString('en-GB', { weekday: 'short', timeZone });
		return `since ${day}`;
	}

	function fmt(n: number): string {
		return Math.round(n).toLocaleString('en-US');
	}

	/**
	 * Scores have decimals, so a faster clear of a key can gain 0.1. Gains show
	 * as whole points, and one under half a point would read "+0".
	 */
	function showsGain(gain: number | null | undefined): gain is number {
		return Math.round(gain ?? 0) >= 1;
	}
	const gainers = $derived(view.gainers.filter((entry) => showsGain(entry.weekGain)));

	// Fill in members without a recent lookup, a batch at a time.
	let filling = $state(false);
	let failedLookups = $state(0);
	let fillFailed = $state(false);
	/** Members looked up since the page data was last read; the progress counts them. */
	let lookedUpSince = $state(0);
	const checked = $derived(Math.min(view.maxLevelCount, view.checkedCount + lookedUpSince));
	/** Bumped to stop a running fill (another guild opened, or the page left). */
	let fillRun = 0;

	async function fill(key: GuildKey) {
		const run = ++fillRun;
		filling = true;
		fillFailed = false;
		failedLookups = 0;
		lookedUpSince = 0;
		let reloadedAt = 0;
		/** Read the page data again, so the members looked up so far show. */
		const reload = async () => {
			await invalidate('app:guild');
			if (run !== fillRun) return;
			lookedUpSince = 0;
			reloadedAt = Date.now();
		};
		try {
			for (let round = 0; round < MAX_ROUNDS; round++) {
				const response = await fetch('/api/guild/refresh', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ region: key.region, realm: key.realm, guild: key.slug })
				});
				if (run !== fillRun) return;
				if (!response.ok) {
					fillFailed = true;
					break;
				}
				const progress = (await response.json()) as {
					updated: number;
					failed: number;
					remaining: number;
				};
				if (run !== fillRun) return;
				failedLookups += progress.failed;
				lookedUpSince += progress.updated;
				if (progress.remaining === 0 || progress.updated + progress.failed === 0) break;
				if (lookedUpSince > 0 && Date.now() - reloadedAt >= RELOAD_EVERY_MS) await reload();
				if (run !== fillRun) return;
			}
		} catch (error) {
			if (run !== fillRun) return;
			logClientError('guild', 'member refresh failed', error);
			fillFailed = true;
		}
		// However the lookups ended, show the members they did reach.
		try {
			if (lookedUpSince > 0) await reload();
		} catch (error) {
			if (run === fillRun) logClientError('guild', 'reload after member refresh failed', error);
		} finally {
			if (run === fillRun) filling = false;
		}
	}

	async function copyLink() {
		try {
			await navigator.clipboard.writeText(window.location.origin + window.location.pathname);
			track('share_link', 'guild');
			toast.success('Link copied.');
		} catch (error) {
			logClientError('guildPage', 'copy link failed', error);
			toast.error('Could not copy the link.');
		}
	}

	// Runs again only when another guild is opened: reloads keep the same id.
	const guildId = $derived(`${data.key.region}/${data.key.realm}/${data.key.slug}`);
	$effect(() => {
		void guildId;
		untrack(() => {
			showAll = false;
			showAllPlayers = false;
			lookedUpSince = 0;
			if (data.view.pendingCount > 0 && !isBotUserAgent(navigator.userAgent)) {
				void fill(data.key);
			}
		});
		return () => {
			fillRun++;
			filling = false;
		};
	});

	const seoTitle = $derived(`${guild.name} Mythic+ Leaderboard | Mr. Mythical`);
	const seoDescription = $derived(
		`Mythic+ leaderboard for ${guild.name} on ${guild.realmName} (${regionLabel}): every max-level member's score, best timed key and this week's gains.`
	);
</script>

<SEO title={seoTitle} description={seoDescription} />

{#snippet gradientLink(player: PlayerRow)}
	<a
		class="grad-link"
		href={player.main.href}
		title={gradientLabel(player)}
		aria-label={gradientLabel(player)}
	>
		<GradientMini parts={player.parts} />
		<span class="grad-score tabular">{points(player.gradient ?? 0)}</span>
	</a>
{/snippet}

<main class="container mx-auto px-4 py-8" style:--gradient-scale={scale}>
	<header class="guild-header">
		<div class="identity">
			<p class="eyebrow">
				{regionLabel} · {guild.realmName}{#if factionLabel}{` · ${factionLabel}`}{/if}
			</p>
			<h1 class="name">{guild.name}</h1>
			<p class="meta tabular">
				{fmt(view.memberCount)}
				{view.memberCount === 1 ? 'member' : 'members'} · {fmt(view.maxLevelCount)} at max level
			</p>
		</div>
		<div class="score-block">
			<p class="score-label">Gained this week</p>
			<p class="score tabular" class:score--none={weekTotal <= 0}>
				{weekTotal > 0 ? `+${fmt(weekTotal)}` : '0'}
			</p>
			<p class="score-note">Mythic+ score, all members</p>
		</div>
	</header>

	<div class="toolbar">
		<div class="progress-block">
			<p class="updated tabular" aria-live="polite">
				{#if view.maxLevelCount === 0}
					No member is at max level yet.
				{:else if filling}
					Looking up members on Battle.net: {fmt(checked)} of {fmt(view.maxLevelCount)}
					done
				{:else}
					{fmt(checked)} of {fmt(view.maxLevelCount)} max-level members up to date
				{/if}
				{#if data.stale}
					· Battle.net did not respond, so this is the last saved roster
				{/if}
			</p>
			{#if filling && view.maxLevelCount > 0}
				<div
					class="progress"
					role="progressbar"
					aria-label="Members looked up"
					aria-valuemin={0}
					aria-valuemax={view.maxLevelCount}
					aria-valuenow={checked}
				>
					<span style={`width: ${(checked / view.maxLevelCount) * 100}%;`}></span>
				</div>
			{/if}
			{#if !filling && (fillFailed || failedLookups > 0)}
				<p class="updated">
					{#if fillFailed}
						Battle.net stopped answering, so some members are missing. Reload the page in a few
						minutes.
					{:else}
						{failedLookups}
						{failedLookups === 1 ? 'member' : 'members'} could not be loaded right now and will be tried
						again later.
					{/if}
				</p>
			{/if}
		</div>
		<div class="actions">
			<button type="button" class="btn" onclick={copyLink}>
				<LinkIcon class="h-4 w-4" />
				Copy link
			</button>
		</div>
	</div>

	<!-- This week -->
	<section class="section" aria-labelledby="week-heading">
		<div class="section-head">
			<h2 id="week-heading" class="section-title">Who pushed most this week</h2>
			<p class="section-note">
				Since {gainsSince.firstVisit ? 'this page started tracking on' : 'the reset on'}
				{dayLabel(gainsSince.date)}
			</p>
		</div>
		{#if gainers.length > 0}
			<ol class="gain-list">
				{#each gainers as entry, i (entry.key)}
					<li class="gain-item">
						<span class="rank tabular">{i + 1}</span>
						<span class="member-cell">
							<a
								class="member"
								href={entry.href}
								style={`--class-color: ${classColorVar(entry.className, 'currentColor')};`}
							>
								{entry.displayName}
							</a>
							{#if supporters.has(entry.key)}<SupporterBadge size="small" iconOnNarrow />{/if}
						</span>
						<span class="gain tabular">
							+{fmt(entry.weekGain ?? 0)}{#if entry.gainSince}<span class="since">
									{sinceLabel(entry.gainSince)}
								</span>{/if}
						</span>
						<span class="muted tabular">
							<ScoreColor score={entry.score}>{fmt(entry.score)}</ScoreColor>
						</span>
					</li>
				{/each}
			</ol>
		{:else}
			<p class="empty">
				No score gained yet this week. A gain shows up after a member times a key and their score is
				looked up again.
			</p>
		{/if}
	</section>

	<!-- Leaderboard -->
	<section class="section" aria-labelledby="board-heading">
		<div class="section-head">
			<h2 id="board-heading" class="section-title">Leaderboard</h2>
			<p class="section-note tabular">
				{fmt(view.leaderboard.length)} max-level {view.leaderboard.length === 1
					? 'member'
					: 'members'} with a Mythic+ score{#if waiting > 0}{` · ${fmt(waiting)} not loaded yet`}{/if}
			</p>
		</div>
		{#if view.leaderboard.length > 0}
			<div class="table-wrap">
				<table class="data-table">
					<thead>
						<tr>
							<th scope="col" class="rank-col">#</th>
							<th scope="col">Member</th>
							{#if playerOf.size > 0}
								<th scope="col" class="grad-col" title="The gradient of the member's player">
									Gradient
								</th>
							{/if}
							<th scope="col" class="num">Score</th>
							<th scope="col" class="num">This week</th>
							<th scope="col" class="num">Best timed</th>
						</tr>
					</thead>
					<tbody>
						{#each board as entry, i (entry.key)}
							{@const player = playerOf.get(entry.key)}
							<tr>
								<td class="rank tabular">{i + 1}</td>
								<th scope="row">
									<a
										class="member"
										href={entry.href}
										style={`--class-color: ${classColorVar(entry.className, 'currentColor')};`}
									>
										{entry.displayName}
									</a>
									{#if supporters.has(entry.key)}<span class="badge-slot">
											<SupporterBadge size="small" iconOnNarrow />
										</span>{/if}
									{#if entry.specName || entry.className}
										<span class="spec muted">
											{[entry.specName, entry.className].filter(Boolean).join(' ')}
										</span>
									{/if}
									{#if player}
										<!-- On a phone the table has no room for another column. -->
										<span class="grad-inline">{@render gradientLink(player)}</span>
									{/if}
								</th>
								{#if playerOf.size > 0}
									<td class="grad-col">
										{#if player}{@render gradientLink(player)}{/if}
									</td>
								{/if}
								<td class="num tabular">
									<ScoreColor score={entry.score}>{fmt(entry.score)}</ScoreColor>
								</td>
								<td class="num tabular">
									{#if showsGain(entry.weekGain)}<span class="gain">
											+{fmt(entry.weekGain)}
										</span>{#if entry.gainSince}<span class="since">
												{sinceLabel(entry.gainSince)}
											</span>{/if}{:else}<span class="muted">—</span>{/if}
								</td>
								<td class="num tabular">
									{#if entry.bestTimed}+{entry.bestTimed}{:else}<span class="muted">—</span>{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			{#if view.leaderboard.length > BOARD_TOP}
				<button type="button" class="btn show-all" onclick={() => (showAll = !showAll)}>
					{showAll ? `Show the top ${BOARD_TOP}` : `Show all ${fmt(view.leaderboard.length)}`}
				</button>
			{/if}
		{:else}
			<p class="empty">
				{filling
					? 'Scores are loading…'
					: view.maxLevelCount === 0
						? 'No member is at max level yet.'
						: 'No max-level member has a Mythic+ score yet.'}
			</p>
		{/if}

		{#if view.unscored.length > 0}
			<details class="unscored">
				<summary>
					{fmt(view.unscored.length)} max-level {view.unscored.length === 1
						? 'member has'
						: 'members have'} no Mythic+ score this season
				</summary>
				<ul class="chips">
					{#each view.unscored as m (m.key)}
						<li>
							<a class="chip" href={m.href}>
								<span
									class="class-dot"
									style={`background: ${classColorVar(m.className, 'currentColor')};`}
									aria-hidden="true"
								></span>
								{m.displayName}
							</a>
						</li>
					{/each}
				</ul>
			</details>
		{/if}
		<p class="footnote">
			Scores and runs come from Battle.net; scores are coloured on Raider.IO's scale. While this
			page is open, it looks up every member not checked since the weekly reset or in the last 6
			hours. Gains count from the reset, using the time Battle.net records for each key; a gain
			marked "since" a day counts from then, because the member was first checked after they had
			played. Characters whose owners hid their page are left out. {#if playerOf.size > 0}A gradient
				bar marks a member whose player signed in here: it shows the score colours all of that
				player's characters light, and opens their main character's page.{/if}
		</p>
	</section>

	<!-- Players -->
	<section class="section" aria-labelledby="players-heading">
		<div class="section-head">
			<h2 id="players-heading" class="section-title">Players</h2>
			{#if players.length > 0}
				<p class="section-note tabular">
					{fmt(players.length)}
					{players.length === 1 ? 'player' : 'players'} with a public profile
				</p>
			{/if}
		</div>
		{#if players.length > 0}
			<div class="table-wrap">
				<table class="data-table players">
					<thead>
						<tr>
							<th scope="col" class="rank-col">#</th>
							<th scope="col">Player</th>
							<th scope="col">Gradient</th>
							<th scope="col" class="num" title="Max-level characters on the account">
								Characters
							</th>
							<th scope="col" class="num">Highest score</th>
							<th
								scope="col"
								class="num"
								title="Score their characters in this guild gained this week"
							>
								This week
							</th>
						</tr>
					</thead>
					<tbody>
						{#each shownPlayers as player, i (player.main.key)}
							<tr>
								<td class="rank tabular">{i + 1}</td>
								<th scope="row" class="player">
									<a
										class="main-name"
										href={player.main.href}
										style={`--class-color: ${classColorVar(player.main.className, 'currentColor')};`}
									>
										{player.main.name}
									</a>
									{#if player.you}<span class="you">you</span>{/if}
									{#if player.supporter}<span class="badge-slot">
											<SupporterBadge size="small" iconOnNarrow />
										</span>{/if}
									{#if player.others.length > 0}
										<span class="here">
											<span>{player.mainHere ? 'also here:' : 'in this guild as'}</span>
											{#each player.others.slice(0, HERE_SHOWN) as character, n (character.key)}
												{#if n > 0}<span class="sep" aria-hidden="true">·</span>{/if}
												<a
													class="member"
													href={character.href}
													style={`--class-color: ${classColorVar(character.className, 'currentColor')};`}
												>
													{character.name}
												</a>
											{/each}
											{#if player.others.length > HERE_SHOWN}
												<span class="sep" aria-hidden="true">·</span>
												<span>{player.others.length - HERE_SHOWN} more</span>
											{/if}
										</span>
									{/if}
								</th>
								<td class="grad">
									{#if player.gradient !== null}
										<span class="grad-cell" title={gradientLabel(player)}>
											<GradientMini parts={player.parts} />
											<span class="grad-score tabular">{points(player.gradient)}</span>
										</span>
									{:else}
										<span class="muted">—</span>
									{/if}
								</td>
								<td
									class="num tabular count"
									data-unit={player.characters === 1 ? 'character' : 'characters'}
								>
									{fmt(player.characters)}
								</td>
								<td class="num tabular high" class:none={player.scores.length === 0}>
									{#if player.scores.length > 0}
										<ScoreColor score={player.scores[0]}>{fmt(player.scores[0])}</ScoreColor>
									{:else}
										<span class="muted">—</span>
									{/if}
								</td>
								<td class="num tabular week" class:none={!showsGain(player.weekGain)}>
									{#if showsGain(player.weekGain)}
										<span class="gain">+{fmt(player.weekGain)}</span>
									{:else}
										<span class="muted">—</span>
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			{#if players.length > PLAYERS_TOP}
				<button
					type="button"
					class="btn show-all"
					onclick={() => (showAllPlayers = !showAllPlayers)}
				>
					{showAllPlayers ? `Show the top ${PLAYERS_TOP}` : `Show all ${fmt(players.length)}`}
				</button>
			{/if}
		{:else}
			<p class="empty">No player in this guild has a public profile here yet.</p>
		{/if}

		{#if !signedIn}
			<div class="join">
				<p class="join-text">
					In this guild? Sign in with Battle.net and you are listed here under your main character,
					with your gradient. Your profile is public unless you make it private.
				</p>
				<button type="button" class="btn" onclick={startSignIn}>
					<LogIn class="h-4 w-4" />
					Sign in with Battle.net
				</button>
			</div>
		{:else if data.viewerPrivate}
			<div class="join">
				<p class="join-text">
					Your profile is private, so your characters in this guild are not listed here.
				</p>
				<a class="btn" href="/profile#public-profile">Profile settings</a>
			</div>
		{/if}
		<p class="footnote">
			Players who signed in here are listed under their main character: the one they picked, else
			their highest score. Players who made their profile private are left out. A gradient is what
			all of a player's max-level characters light on Raider.IO's score colours, in this guild or
			not; characters whose page they hid are left out. <a class="inline-link" href="/gradient">
				How a gradient is scored
			</a>.
		</p>
	</section>

	{#if data.discordInstallUrl}
		<section class="section" aria-labelledby="discord-heading">
			<h2 id="discord-heading" class="section-title">Post it to your Discord every week</h2>
			<p class="body-text">
				After each weekly reset the Mr. Mythical bot posts last week's biggest gains and the top
				scores to a channel. Add the bot to your server, then type
				<code>/guild-post set</code> in the channel you want.
			</p>
			<a class="btn" href={data.discordInstallUrl} rel="noopener" target="_blank">Add to Discord</a>
		</section>
	{/if}

	<Toaster richColors />
</main>
<Footer />

<style>
	.guild-header {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 24px;
		flex-wrap: wrap;
		padding-bottom: 16px;
	}

	.identity {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 0;
	}

	.eyebrow,
	.score-label,
	.data-table thead th {
		font-family: var(--font-body);
		font-size: 0.75rem;
		font-weight: 500;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: hsl(var(--muted-foreground));
		margin: 0;
	}

	.eyebrow {
		color: hsl(var(--link));
	}

	.name {
		font-family: var(--font-heading);
		font-size: clamp(2rem, 5vw, 3rem);
		font-weight: 700;
		line-height: 1.05;
		letter-spacing: -0.02em;
		margin: 0;
		overflow-wrap: anywhere;
	}

	.meta {
		margin: 0;
		font-size: 0.9375rem;
		color: hsl(var(--muted-foreground));
	}

	.score-block {
		text-align: right;
	}

	.score {
		font-family: var(--font-heading);
		font-size: clamp(2.25rem, 5vw, 3.25rem);
		font-weight: 700;
		line-height: 1;
		margin: 4px 0 0;
		color: hsl(var(--link));
	}

	.score--none {
		color: hsl(var(--muted-foreground));
	}

	.score-note {
		margin: 6px 0 0;
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}

	.toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
		padding: 12px 0;
		border-top: 1px solid hsl(var(--border));
		border-bottom: 1px solid hsl(var(--border));
	}

	.progress-block {
		display: flex;
		flex-direction: column;
		gap: 8px;
		min-width: 0;
		flex: 1 1 320px;
	}

	.updated {
		margin: 0;
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}

	.progress {
		height: 4px;
		max-width: 360px;
		border-radius: 999px;
		background: hsl(var(--muted));
		overflow: hidden;
	}

	.progress span {
		display: block;
		height: 100%;
		background: hsl(var(--link));
		transition: width 0.4s ease;
	}

	.actions {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
	}

	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		min-height: 40px;
		padding: 8px 12px;
		border: 1px solid hsl(var(--border));
		border-radius: 6px;
		font-family: var(--font-body);
		font-size: 0.875rem;
		font-weight: 500;
		cursor: pointer;
		background: transparent;
		color: hsl(var(--foreground));
		text-decoration: none;
	}

	.btn:hover:not(:disabled) {
		border-color: hsl(var(--foreground));
	}

	.btn:focus-visible,
	.chip:focus-visible,
	.member:focus-visible,
	.grad-link:focus-visible,
	.main-name:focus-visible,
	.inline-link:focus-visible,
	.unscored summary:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	.section {
		padding: clamp(24px, 4vw, 36px) 0;
		border-bottom: 1px solid hsl(var(--border));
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
		font-size: clamp(1.25rem, 2.6vw, 1.625rem);
		font-weight: 700;
		margin: 0 0 12px;
	}

	.section-head .section-title {
		margin: 0;
	}

	.section-note {
		margin: 0;
		font-size: 0.875rem;
		color: hsl(var(--muted-foreground));
	}

	.body-text {
		margin: 0 0 14px;
		max-width: 68ch;
		font-size: 0.9375rem;
		line-height: 1.5;
	}

	.body-text code {
		padding: 1px 5px;
		border-radius: 4px;
		background: hsl(var(--muted));
		font-size: 0.875rem;
	}

	.empty {
		margin: 0;
		max-width: 68ch;
		font-size: 0.9375rem;
		color: hsl(var(--muted-foreground));
	}

	.muted {
		color: hsl(var(--muted-foreground));
	}

	/* Names in class colour (app.css darkens the light-mode shades so they stay readable). */
	.member {
		font-weight: 600;
		color: var(--class-color, inherit);
		text-decoration: none;
	}

	.member:hover {
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.gain {
		font-weight: 600;
		color: hsl(var(--link));
	}

	.since {
		margin-left: 0.4em;
		font-size: 0.8em;
		font-weight: 400;
		color: hsl(var(--muted-foreground));
		white-space: nowrap;
	}

	.gain-list,
	.chips {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.gain-list {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
		gap: 0 32px;
	}

	.gain-item {
		display: grid;
		grid-template-columns: 28px minmax(0, 1fr) auto auto;
		gap: 12px;
		align-items: baseline;
		padding: 8px 0;
		border-top: 1px solid hsl(var(--border));
		font-size: 0.9375rem;
	}

	.member-cell {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}

	.gain-item .member {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.rank {
		font-weight: 700;
		color: hsl(var(--muted-foreground));
	}

	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.chip {
		display: inline-flex;
		align-items: center;
		min-height: 32px;
		padding: 4px 12px;
		border: 1px solid hsl(var(--border));
		border-radius: 999px;
		font-size: 0.875rem;
		font-weight: 600;
		text-decoration: none;
	}

	.chip:hover {
		border-color: hsl(var(--foreground));
	}

	.class-dot {
		width: 8px;
		height: 8px;
		margin-right: 6px;
		border-radius: 999px;
		box-shadow: 0 0 0 1px hsl(var(--border));
	}

	.table-wrap {
		overflow-x: auto;
	}

	.data-table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.9375rem;
	}

	.data-table th,
	.data-table td {
		padding: 10px 12px 10px 0;
		border-top: 1px solid hsl(var(--border));
		text-align: left;
		white-space: nowrap;
	}

	.data-table thead th {
		border-top: none;
	}

	.data-table tbody th {
		font-weight: 600;
	}

	.data-table .num {
		text-align: right;
		padding-right: 0;
		padding-left: 16px;
	}

	.rank-col {
		width: 36px;
	}

	.spec,
	.badge-slot {
		margin-left: 8px;
	}

	.spec {
		font-size: 0.8125rem;
		font-weight: 400;
	}

	.show-all {
		margin-top: 14px;
	}

	.unscored {
		margin-top: 18px;
	}

	.unscored summary {
		cursor: pointer;
		font-size: 0.875rem;
		color: hsl(var(--muted-foreground));
	}

	.unscored .chips {
		margin-top: 10px;
	}

	.footnote {
		margin: 14px 0 0;
		max-width: 96ch;
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}

	.inline-link {
		color: hsl(var(--link));
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	/* A player's gradient: a small bar with its score. */
	.grad-link,
	.grad-cell {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		color: inherit;
		text-decoration: none;
	}

	.grad-link {
		--gradient-mini-width: 80px;
	}

	.grad-cell {
		--gradient-mini-width: 168px;
		--gradient-mini-height: 12px;
	}

	.grad-score {
		font-size: 0.875rem;
		font-weight: 600;
	}

	.grad-link:hover .grad-score {
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.grad-inline {
		display: none;
	}

	.grad-col {
		padding-left: 8px;
	}

	/* A player goes by their main, in its class colour like every other name here. */
	.main-name {
		font-family: var(--font-heading);
		font-size: 1rem;
		font-weight: 700;
		color: var(--class-color, hsl(var(--foreground)));
		text-decoration: none;
	}

	.main-name:hover {
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.you {
		margin-left: 6px;
		padding: 1px 6px;
		border: 1px solid hsl(var(--border));
		border-radius: 999px;
		font-family: var(--font-body);
		font-size: 0.6875rem;
		font-weight: 500;
		color: hsl(var(--muted-foreground));
	}

	/* Their other characters in this guild, under the main. */
	.here {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 2px 6px;
		max-width: 52ch;
		margin-top: 2px;
		font-size: 0.8125rem;
		font-weight: 400;
		color: hsl(var(--muted-foreground));
		white-space: normal;
	}

	.join {
		display: flex;
		align-items: center;
		gap: 12px 16px;
		flex-wrap: wrap;
		margin-top: 16px;
	}

	.join-text {
		margin: 0;
		max-width: 60ch;
		font-size: 0.9375rem;
		line-height: 1.5;
	}

	@media (max-width: 640px) {
		.score-block {
			text-align: left;
		}

		.spec {
			display: none;
		}

		/* "since Mon" goes under the gain and the columns stand closer, so the table fits a phone. */
		.data-table .since {
			display: block;
			margin-left: 0;
		}

		.data-table .num {
			padding-left: 10px;
		}

		/* The member's gradient moves under the name. */
		.grad-col {
			display: none;
		}

		/* As wide as the names make the column, so the table gets no wider; the score is under Players. */
		.grad-inline {
			display: block;
			max-width: 96px;
			margin-top: 4px;
		}

		.grad-inline .grad-link {
			display: block;
			--gradient-mini-width: 100%;
		}

		.grad-inline .grad-score {
			display: none;
		}

		/* Each player becomes a block: main and characters, the bar, then the figures as a line. */
		.players thead {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}

		.players tr {
			display: flex;
			flex-wrap: wrap;
			align-items: baseline;
			gap: 6px 10px;
			padding: 12px 0;
			border-top: 1px solid hsl(var(--border));
		}

		.players th,
		.players td,
		.players .num {
			padding: 0;
			border: 0;
			text-align: left;
			white-space: normal;
		}

		.players .rank {
			flex: 0 0 22px;
		}

		.players .player {
			flex: 1 1 0;
			min-width: 0;
		}

		.players .grad {
			flex: 0 0 100%;
			padding-left: 32px;
		}

		.players .grad-cell {
			display: flex;
			--gradient-mini-width: 100%;
		}

		.players .grad-cell :global(.mini) {
			flex: 1 1 auto;
			width: auto;
		}

		.players .count {
			padding-left: 32px;
		}

		.players .count,
		.players .high,
		.players .week {
			font-size: 0.875rem;
		}

		.players .none {
			display: none;
		}

		.players .count::after,
		.players .high::before,
		.players .week::after {
			font-weight: 400;
			color: hsl(var(--muted-foreground));
		}

		.players .count::after {
			content: ' ' attr(data-unit);
		}

		.players .high::before {
			content: '· highest ';
		}

		.players .week::before {
			content: '· ';
			color: hsl(var(--muted-foreground));
		}

		.players .week::after {
			content: ' this week';
		}
	}
</style>
