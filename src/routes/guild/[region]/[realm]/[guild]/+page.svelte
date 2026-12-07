<script lang="ts">
	import { untrack } from 'svelte';
	import { invalidate } from '$app/navigation';
	import { Toaster, toast } from 'svelte-sonner';
	import LinkIcon from '@lucide/svelte/icons/link';
	import SEO from '../../../../../components/seo.svelte';
	import Footer from '../../../../../components/layout/footer.svelte';
	import SupporterBadge from '../../../../../components/supporterBadge.svelte';
	import ScoreColor from '../../../../../components/scoreColor.svelte';
	import { classColorVar } from '$lib/ui/classColors';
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
	/** Refresh calls per visit: 20 members each, enough for a very large guild. */
	const MAX_ROUNDS = 60;

	let showAll = $state(false);
	const board = $derived(showAll ? view.leaderboard : view.leaderboard.slice(0, BOARD_TOP));
	const weekTotal = $derived(
		Math.round(view.leaderboard.reduce((sum, e) => sum + (e.weekGain ?? 0), 0))
	);
	const waiting = $derived(view.maxLevelCount - view.leaderboard.length - view.unscored.length);

	/** Gains count from the reset, or from when the guild was first opened here. */
	const gainsSince = $derived.by(() => {
		const reset = new Date(data.weekStart);
		const first = new Date(guild.firstSeenAt);
		return first > reset ? { date: first, firstVisit: true } : { date: reset, firstVisit: false };
	});

	function dayLabel(date: Date): string {
		return date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
	}

	/** For a gain that counts from a later first check than the reset. */
	function sinceLabel(date: Date): string {
		return `since ${date.toLocaleDateString(undefined, { weekday: 'short' })}`;
	}

	function fmt(n: number): string {
		return Math.round(n).toLocaleString('en-US');
	}

	// Fill in members without a recent lookup, a batch at a time.
	let filling = $state(false);
	let failedLookups = $state(0);
	let fillFailed = $state(false);
	/** Bumped to stop a running fill (another guild opened, or the page left). */
	let fillRun = 0;

	async function fill(key: GuildKey) {
		const run = ++fillRun;
		filling = true;
		fillFailed = false;
		failedLookups = 0;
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
				if (progress.updated > 0) await invalidate('app:guild');
				if (run !== fillRun) return;
				if (progress.remaining === 0 || progress.updated + progress.failed === 0) break;
			}
		} catch (error) {
			if (run !== fillRun) return;
			logClientError('guild', 'member refresh failed', error);
			fillFailed = true;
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

<main class="container mx-auto px-4 py-8">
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
				{#if filling}
					Looking up members on Battle.net: {fmt(view.checkedCount)} of {fmt(view.maxLevelCount)}
					done
				{:else}
					{fmt(view.checkedCount)} of {fmt(view.maxLevelCount)} max-level members up to date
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
					aria-valuenow={view.checkedCount}
				>
					<span style={`width: ${(view.checkedCount / view.maxLevelCount) * 100}%;`}></span>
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
		{#if view.gainers.length > 0}
			<ol class="gain-list">
				{#each view.gainers as entry, i (entry.key)}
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
						<span class="gain tabular"
							>+{fmt(entry.weekGain ?? 0)}{#if entry.gainSince}<span class="since"
									>{sinceLabel(entry.gainSince)}</span
								>{/if}</span
						>
						<span class="muted tabular"
							><ScoreColor score={entry.score}>{fmt(entry.score)}</ScoreColor></span
						>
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
							<th scope="col" class="num">Score</th>
							<th scope="col" class="num">This week</th>
							<th scope="col" class="num">Best timed</th>
						</tr>
					</thead>
					<tbody>
						{#each board as entry, i (entry.key)}
							<tr>
								<td class="rank tabular">{i + 1}</td>
								<th scope="row">
									<a
										class="member"
										href={entry.href}
										style={`--class-color: ${classColorVar(entry.className, 'currentColor')};`}
										>{entry.displayName}</a
									>
									{#if supporters.has(entry.key)}<span class="badge-slot"
											><SupporterBadge size="small" iconOnNarrow /></span
										>{/if}
									{#if entry.specName || entry.className}
										<span class="spec muted"
											>{[entry.specName, entry.className].filter(Boolean).join(' ')}</span
										>
									{/if}
								</th>
								<td class="num tabular"
									><ScoreColor score={entry.score}>{fmt(entry.score)}</ScoreColor></td
								>
								<td class="num tabular">
									{#if entry.weekGain}<span class="gain">+{fmt(entry.weekGain)}</span
										>{#if entry.gainSince}<span class="since">{sinceLabel(entry.gainSince)}</span
											>{/if}{:else}<span class="muted">—</span>{/if}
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
				{filling ? 'Scores are loading…' : 'No max-level member has a Mythic+ score yet.'}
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
			played. Characters whose owners hid their page are left out.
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
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}

	@media (max-width: 640px) {
		.score-block {
			text-align: left;
		}

		.spec {
			display: none;
		}
	}
</style>
