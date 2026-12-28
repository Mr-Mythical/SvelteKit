<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { deserialize, enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { Toaster, toast } from 'svelte-sonner';
	import LinkIcon from '@lucide/svelte/icons/link';
	import RefreshIcon from '@lucide/svelte/icons/refresh-cw';
	import SEO from '../../../../../components/seo.svelte';
	import Footer from '../../../../../components/layout/footer.svelte';
	import { classColorVar } from '$lib/ui/classColors';
	import { track } from '$lib/analytics/client';
	import { logClientError } from '$lib/clientLog';
	import { planKeysForGoal } from '$lib/calculations/goalPlan';
	import { memberKey } from '$lib/calculations/teamPlan';
	import { guildKeyFrom, guildPath } from '$lib/calculations/guildView';
	import {
		characterPath,
		dungeonRows,
		GRADIENT_SHARE_PARAM,
		gradientSharePath,
		findGearFixes,
		nextMilestone,
		SLOT_LABELS,
		type GearFix
	} from '$lib/calculations/characterProfile';
	import { formatDelta } from '$lib/gearing/model';
	import type { FarmPicksResult } from '$lib/gearing/farmPicks';
	import type { TierSummary } from '$lib/gearing/tierSummary';
	import type { LoadedGameData } from '$lib/gearing/loadGameData';
	import OwnerGearPlanner from '../../../../../components/character/ownerGearPlanner.svelte';
	import { DISCORD_URL } from '$lib/data/addons';
	import { SITE_ORIGIN } from '$lib/seo';
	import {
		characterGradientSeo,
		characterSeoDescription,
		characterSeoTitle
	} from '$lib/data/seoCopy';
	import ScoreHistoryChart from '../../../../../components/character/scoreHistoryChart.svelte';
	import AccountGradient from '../../../../../components/character/accountGradient.svelte';
	import SupporterBadge from '../../../../../components/supporterBadge.svelte';
	import ScoreColor from '../../../../../components/scoreColor.svelte';
	import type { ArmoryCharacterResponse } from '$lib/gearing/armory';
	import { rankLine } from '$lib/calculations/characterRanks';
	import { MAX_TARGET_SCORE, MIN_TARGET_SCORE } from '$lib/calculations/calculatorState';
	import { WEEK_MS } from '$lib/calculations/titleCutoff';
	import { longDate } from '$lib/ui/dates';
	import { shortHash } from '$lib/calculations/shortHash';

	import type { PageData } from './$types';

	/** The character's full page; +page.svelte shows it when a profile is stored. */
	let { data }: { data: Extract<PageData, { pending: null }> } = $props();

	const profile = $derived(data.profile);
	const armory = $derived(profile.data.armory);
	const score = $derived(profile.data.score);
	/** The score as the header shows it; goals and milestones go by this, so they never disagree with it. */
	const shownScore = $derived(Math.round(score));
	const runs = $derived(profile.data.runs);
	const key = $derived(profile.key);

	const classColor = $derived(classColorVar(armory.characterClass, 'inherit'));
	const guildHref = $derived.by(() => {
		const guild = armory.guild;
		if (!guild) return null;
		// Copies stored before the guild slug was kept fall back to the name.
		const guildKey = guildKeyFrom(key.region, guild.realmSlug, guild.slug ?? guild.name);
		return guildKey ? guildPath(guildKey) : null;
	});
	const specLine = $derived(
		[armory.activeSpec, armory.characterClass].filter(Boolean).join(' ') || 'Unknown spec'
	);
	const realmName = $derived(armory.realm);
	const regionLabel = $derived(key.region.toUpperCase());
	const raiderIoUrl = $derived(
		`https://raider.io/characters/${key.region}/${encodeURIComponent(key.realm)}/${encodeURIComponent(armory.name)}`
	);

	const milestone = $derived(nextMilestone(shownScore));
	const titleScore = (n: number) =>
		n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 1 });
	/** A distance still to go, whole and rounded up, as Discord's /plan writes it. */
	const gapScore = (n: number) => Math.max(1, Math.ceil(n)).toLocaleString('en-US');
	const plan = $derived.by(() => {
		// Plan on the run-sum scale: listed runs and the official score can differ slightly.
		const runTotal = runs.reduce((sum, r) => sum + r.score, 0);
		return planKeysForGoal(runs, runTotal + (milestone - score));
	});
	const firstStep = $derived(plan.steps[0] ?? null);
	const rows = $derived(dungeonRows(runs));
	const fixes = $derived(findGearFixes(armory.equipped));
	const enchantFixes = $derived(fixes.filter((f) => f.issue === 'missing_enchant'));
	const socketFixes = $derived(fixes.filter((f) => f.issue === 'empty_sockets'));
	const fixesBySlot = $derived.by(() => {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a local value the $derived rebuilds
		const map = new Map<string, GearFix[]>();
		for (const fix of fixes) map.set(fix.slot, [...(map.get(fix.slot) ?? []), fix]);
		return map;
	});

	const history = $derived(profile.history);
	const pace = $derived.by(() => {
		if (history.length < 2) return null;
		const first = history[0];
		const last = history[history.length - 1];
		// Weeks that passed, not rows: a week is only stored when the character
		// was looked up, so rows can be weeks apart.
		const weeks = Math.round((Date.parse(last.weekStart) - Date.parse(first.weekStart)) / WEEK_MS);
		// Needs a few weeks of history before a pace means anything.
		if (!(weeks >= 2)) return null;
		const perWeek = (last.score - first.score) / weeks;
		// Under half a point a week would print as '+0 a week'.
		if (perWeek < 0.5) return null;
		return { perWeek, weeksToMilestone: Math.ceil((milestone - score) / perWeek) };
	});

	/** Raider.IO's ranks; copies stored before ranks were kept have none. */
	const ranks = $derived(
		profile.data.ranks
			? rankLine(profile.data.ranks, {
					region: key.region,
					realmName,
					className: armory.characterClass
				})
			: null
	);
	const mates = $derived(
		data.community.playedWith.map((mate) => ({
			...mate,
			href: characterPath(key.region, mate.realm, mate.name)
		}))
	);
	/** This character and up to four regular partners in the team planner. */
	const groupLink = $derived(
		`/team?${[
			key,
			...data.community.playedWith
				.slice(0, 4)
				.map((m) => ({ region: key.region, realm: m.realm, name: m.name }))
		]
			.map((k) => `m=${encodeURIComponent(memberKey(k))}`)
			.join('&')}`
	);
	const teamLink = $derived(`/team?m=${encodeURIComponent(memberKey(key))}`);
	const calculatorLink = $derived(
		`/rating-calculator?${new URLSearchParams({ char: armory.name, region: key.region, realm: key.realm })}`
	);
	const gearingLink = $derived(
		`/gearing?${new URLSearchParams({ region: key.region, realm: key.realm, name: key.name })}`
	);

	/**
	 * A gradient link (`?gradient`, copied from the gradient line) previews the
	 * account's gradient instead of the character, when visitors may see it.
	 */
	const sharedGradient = $derived(
		page.url.searchParams.has(GRADIENT_SHARE_PARAM) &&
			data.account?.public &&
			data.account.scores.length > 0
			? data.account
			: null
	);
	/** Versioned by the last update or by the scores, so previews pick up a change. */
	const shareImage = $derived(
		sharedGradient
			? `${SITE_ORIGIN}${characterPath(key.region, key.realm, key.name)}/gradient.png?v=${shortHash(sharedGradient.scores.join(','))}`
			: `${SITE_ORIGIN}${characterPath(key.region, key.realm, key.name)}/card.png?v=${new Date(profile.fetchedAt).getTime()}`
	);
	const gradientSeo = $derived(
		sharedGradient &&
			characterGradientSeo({
				name: armory.name,
				realm: realmName,
				region: key.region,
				characters: sharedGradient.scores.length
			})
	);
	const seoTitle = $derived(
		gradientSeo ? gradientSeo.title : characterSeoTitle(armory.name, realmName, regionLabel)
	);
	const seoDescription = $derived(
		gradientSeo
			? gradientSeo.description
			: characterSeoDescription({
					name: armory.name,
					spec: specLine,
					realm: realmName,
					region: regionLabel,
					score: profile.data.hasMythicPlus ? score : null,
					next: firstStep && {
						dungeon: firstStep.dungeon,
						level: firstStep.toLevel,
						gain: firstStep.gain
					}
				})
	);

	// ---- Freshness -----------------------------------------------------------

	let now = $state(Date.now());
	let refreshing = $state(false);
	const ageMs = $derived(now - new Date(profile.fetchedAt).getTime());
	// A page whose Mythic+ part failed saved nothing, so the server would fetch
	// again on any visit anyway: no wait before Refresh.
	const canRefresh = $derived(
		profile.data.mythicPlusUnavailable === true || ageMs >= data.refreshAfterMs
	);
	const refreshMinutes = $derived(Math.round(data.refreshAfterMs / 60000));

	// A stored copy that is due for a fetch comes as it is (`refreshDue`), so
	// the page is there at once. The page then asks for the fetch itself, once
	// for each character, and shows what comes back.
	const characterId = $derived(memberKey(key));
	let askedFor = '';
	/**
	 * The character whose fetch has ended, and how. `gone` holds the server's
	 * message when Battle.net answered that there is no such character (renamed,
	 * moved or deleted), which is not Battle.net failing.
	 */
	let settled = $state<{ id: string; failed: boolean; gone: string | null } | null>(null);
	const awaitingRefresh = $derived(profile.refreshDue && settled?.id !== characterId);
	const refreshFailed = $derived(settled?.id === characterId && settled.failed);
	const refreshGone = $derived(settled?.id === characterId ? settled.gone : null);
	/** What the toolbar says after "Updated …": why the copy is as old as it is, or when it can be refreshed. */
	const refreshNote = $derived(
		refreshing
			? 'checking Battle.net for changes'
			: refreshGone
				? `${refreshGone} This is the last saved copy.`
				: profile.data.mythicPlusUnavailable
					? // Nothing was saved before, so there is no older copy to point to.
						'Battle.net did not return the Mythic+ score just now'
					: profile.stale || refreshFailed
						? 'Battle.net did not respond, so this is the last saved copy'
						: !canRefresh
							? `can be refreshed again ${refreshMinutes} minutes after an update`
							: ''
	);

	async function refreshInBackground(id: string, path: string) {
		refreshing = true;
		let failed = true;
		let gone: string | null = null;
		try {
			const response = await fetch(`${path}?/refresh`, {
				method: 'POST',
				body: new FormData(),
				headers: { 'x-sveltekit-action': 'true' }
			});
			const result = deserialize(await response.text());
			if (result.type === 'success') {
				await invalidateAll();
				failed = false;
			} else if (
				result.type === 'failure' &&
				result.status === 404 &&
				typeof result.data?.message === 'string'
			) {
				gone = result.data.message;
			}
		} catch (error) {
			logClientError('characterProfile', 'background refresh failed', error);
		} finally {
			refreshing = false;
			now = Date.now();
			settled = { id, failed, gone };
		}
	}

	$effect(() => {
		if (!profile.refreshDue || askedFor === characterId) return;
		askedFor = characterId;
		const path = characterPath(key.region, key.realm, key.name);
		untrack(() => void refreshInBackground(characterId, path));
	});

	function ago(ms: number): string {
		const minutes = Math.floor(ms / 60000);
		if (minutes < 1) return 'just now';
		if (minutes < 60) return `${minutes} min ago`;
		const hours = Math.floor(minutes / 60);
		if (hours < 24) return `${hours} h ago`;
		const days = Math.floor(hours / 24);
		return `${days} ${days === 1 ? 'day' : 'days'} ago`;
	}

	/**
	 * This week's gain as the page prints it, a whole number. A gain under
	 * half a point would read '+0' or '-0', so the line is left out then, as
	 * on the share card.
	 */
	const weekGain = $derived(profile.week ? Math.round(profile.week.gain) : 0);

	// ---- Farm picks (browser only: the DPS model loads after the page) ------------

	let farm = $state<FarmPicksResult | null>(null);
	let tier = $state<TierSummary | null>(null);
	let gameData = $state.raw<LoadedGameData | null>(null);

	const viewer = $derived(data.viewer);
	/** What is typed in the goal box, as typed: an emptied box stays empty while editing. */
	let goalText = $state<string | null>(null);
	const goalValue = $derived(goalText ?? String(viewer.goal?.targetScore ?? milestone));
	/** The range the server accepts, the same as the calculator's. */
	const MIN_GOAL = MIN_TARGET_SCORE;

	/** Shared result handling for the small owner forms. */
	function formResult(
		success: string | ((data: Record<string, unknown>) => string),
		onSuccess?: () => void
	) {
		return () =>
			async ({
				result,
				update
			}: {
				result: { type: string; data?: Record<string, unknown> };
				update: (opts?: { reset?: boolean; navigate?: boolean }) => Promise<void>;
			}) => {
				// An error (the server failed, or the request never got there) would
				// swap the whole page for the error page: a toast says it instead.
				if (result.type === 'error') {
					toast.error("That didn't go through. Try again in a minute.");
					return;
				}
				// Stay put: with a query in the address (a shared ?gradient link)
				// SvelteKit would go to the page without it and jump to the top.
				await update({ reset: false, navigate: false });
				if (result.type === 'failure') {
					const message = result.data?.message;
					toast.error(typeof message === 'string' ? message : 'That did not work. Try again.');
				} else if (result.type === 'success') {
					onSuccess?.();
					toast.success(typeof success === 'string' ? success : success(result.data ?? {}));
				}
			};
	}
	let farmLoading = $state(true);

	async function loadFarmPicks() {
		try {
			const [{ loadGearingGameData }, { computeFarmPicks }, { tierSummary }] = await Promise.all([
				import('$lib/gearing/loadGameData'),
				import('$lib/gearing/farmPicks'),
				import('$lib/gearing/tierSummary')
			]);
			const loaded = await loadGearingGameData();
			gameData = loaded;
			tier = tierSummary(armory.characterClass, armory.equipped);
			farm = computeFarmPicks(loaded, armory as ArmoryCharacterResponse);
		} catch (error) {
			logClientError('characterProfile', 'farm picks failed', error);
			farm = {
				kind: 'unavailable',
				reason: 'The gear model failed to load. Refresh to try again.'
			};
		} finally {
			farmLoading = false;
		}
	}

	const topPick = $derived(farm?.kind === 'ok' ? (farm.picks[0] ?? null) : null);

	async function copyLink() {
		try {
			await navigator.clipboard.writeText(window.location.origin + window.location.pathname);
			track('share_link', 'character');
			toast.success('Link copied.');
		} catch (error) {
			logClientError('characterProfile', 'copy link failed', error);
			toast.error('Could not copy the link.');
		}
	}

	onMount(() => {
		const timer = window.setInterval(() => (now = Date.now()), 30000);
		return () => window.clearInterval(timer);
	});

	// The heavy gear model, once the page has painted: for each copy of each
	// character, but not for a copy that a fetch is about to replace.
	$effect(() => {
		void characterId;
		void profile.fetchedAt;
		if (awaitingRefresh) return;
		const idle = window.setTimeout(() => void loadFarmPicks(), 300);
		return () => window.clearTimeout(idle);
	});
</script>

<SEO
	title={seoTitle}
	description={seoDescription}
	image={shareImage}
	imageSize={{ width: 1200, height: 630 }}
	shareUrl={sharedGradient
		? `${SITE_ORIGIN}${gradientSharePath(characterPath(key.region, key.realm, key.name))}`
		: undefined}
/>

<main class="container mx-auto px-4 py-8">
	<!-- Header -->
	<header class="profile-header">
		<div class="identity">
			<p class="eyebrow">{regionLabel} · {realmName}</p>
			<div class="name-row">
				<h1 class="name" style={`color: ${classColor};`}>{armory.name}</h1>
				{#if data.supporter}<SupporterBadge href="/support" />{/if}
			</div>
			<p class="meta">
				<span>{specLine}</span>
				{#if armory.guild}
					<span aria-hidden="true">·</span>
					{#if guildHref}
						<a class="guild-link" href={guildHref}>&lt;{armory.guild.name}&gt;</a>
					{:else}
						<span>&lt;{armory.guild.name}&gt;</span>
					{/if}
				{/if}
				{#if armory.equippedItemLevel}
					<span aria-hidden="true">·</span>
					<span class="tabular">{armory.equippedItemLevel} item level</span>
				{/if}
			</p>
		</div>
		<div class="score-block">
			<p class="score-label">Mythic+ score</p>
			<p class="score tabular">
				{#if profile.data.hasMythicPlus}<ScoreColor {score}>{shownScore}</ScoreColor>{:else}—{/if}
			</p>
			{#if profile.week && weekGain !== 0}
				<!-- longDate: the site's fixed format and time zone, so the server and every browser write the same date. -->
				<p class="week tabular" class:week--down={weekGain < 0}>
					{weekGain > 0 ? '+' : ''}{weekGain}
					{profile.week.fromReset ? 'this week' : `since ${longDate(profile.week.since)}`}
				</p>
			{/if}
			{#if ranks}
				<p class="ranks tabular">
					<a
						class="ranks-link"
						href={raiderIoUrl}
						rel="noopener"
						target="_blank"
						title="Raider.IO ranks by Mythic+ score this season. The spec rank is for the spec most of the score was timed as."
					>
						{ranks}
					</a>
				</p>
			{/if}
		</div>
	</header>

	<div class="toolbar">
		<p class="updated">
			Updated {ago(ageMs)}{refreshNote ? ` · ${refreshNote}` : ''}
		</p>
		<div class="actions">
			<form
				method="POST"
				action="?/refresh"
				use:enhance={() => {
					refreshing = true;
					return async ({ result, update }) => {
						if (result.type === 'error') {
							// The request never got an answer: keep the page, say so.
							refreshing = false;
							toast.error('Could not refresh. Try again shortly.');
							return;
						}
						await update({ navigate: false });
						refreshing = false;
						now = Date.now();
						if (result.type === 'failure') {
							const message = result.data?.message;
							toast.error(
								typeof message === 'string' ? message : 'Could not refresh. Try again shortly.'
							);
						} else if (result.type === 'success') {
							toast.success('Updated.');
						}
					};
				}}
			>
				<button
					type="submit"
					class="btn btn-ghost"
					disabled={!canRefresh || refreshing}
					title={canRefresh
						? 'Fetch the latest data'
						: `Data is less than ${refreshMinutes} minutes old`}
				>
					<RefreshIcon class="h-4 w-4" />
					{refreshing ? 'Refreshing…' : 'Refresh'}
				</button>
			</form>
			<a class="btn btn-ghost" href={teamLink} data-track-label="team">Plan with my group</a>
			<a class="btn btn-ghost" href={calculatorLink} data-track-label="calculator">
				Open in calculator
			</a>
			<button type="button" class="btn btn-ghost" onclick={copyLink}>
				<LinkIcon class="h-4 w-4" />
				Copy link
			</button>
		</div>
	</div>

	{#if viewer.owner && viewer.hidden}
		<p class="hidden-banner" role="status">
			This page is hidden. Only you can see it, and it is left out of rankings and search.
		</p>
	{/if}

	{#if data.account}
		<AccountGradient
			account={data.account}
			character={{ region: key.region, realm: key.realm, name: armory.name }}
		/>
	{/if}

	{#if viewer.signedIn}
		<section class="owner" aria-label="Your tracking">
			<form
				class="owner-row"
				method="POST"
				action="?/setGoal"
				use:enhance={formResult(
					(d) => (d.goalRemoved ? 'Goal removed.' : 'Goal saved.'),
					() => (goalText = null)
				)}
			>
				<span class="owner-label">Score goal</span>
				<div class="owner-body">
					{#if viewer.goalUnknown}
						<!-- The goals could not be read: offering 'Track goal' would act as if there were none. -->
						<span class="muted">Could not load your goals right now.</span>
					{:else}
						{#if viewer.goal}
							<span class="tabular">
								<strong>
									<ScoreColor score={viewer.goal.targetScore}>{viewer.goal.targetScore}</ScoreColor>
								</strong>
								<!-- The raw score, as the saved goal, Discord and the dashboard use: 2999.6 has not reached 3000. -->
								{#if score < viewer.goal.targetScore}
									· {gapScore(viewer.goal.targetScore - score)} to go
								{:else}
									· reached
								{/if}
							</span>
						{/if}
						<input
							class="control control--short tabular"
							type="number"
							name="target"
							min={MIN_GOAL}
							max={MAX_TARGET_SCORE}
							step="1"
							aria-label="Target score"
							value={goalValue}
							oninput={(e) => (goalText = e.currentTarget.value)}
						/>
						<button class="btn" type="submit">{viewer.goal ? 'Change' : 'Track goal'}</button>
						{#if viewer.goal}
							<!-- Removing ignores the target box, so its checks do not apply. -->
							<button class="btn btn-quiet" type="submit" formaction="?/removeGoal" formnovalidate>
								Remove
							</button>
						{/if}
					{/if}
				</div>
			</form>

			<div class="owner-row">
				<span class="owner-label">Discord</span>
				<div class="owner-body">
					{#if viewer.discord?.linked}
						<form
							method="POST"
							action="?/reminders"
							use:enhance={formResult((d) => (d.reminders ? 'Reminders on.' : 'Reminders off.'))}
						>
							<span>Weekly goal reminders are {viewer.discord.reminders ? 'on' : 'off'}.</span>
							<input type="hidden" name="enabled" value={viewer.discord.reminders ? '0' : '1'} />
							<button class="btn btn-quiet" type="submit">
								{viewer.discord.reminders ? 'Turn off' : 'Turn on'}
							</button>
						</form>
					{:else if viewer.discord === null}
						<!-- This block is for signed-in visitors, where null means the link could not be read. -->
						<span class="muted">Could not load your Discord link right now.</span>
					{:else}
						<span class="muted">
							Get your goals in a weekly Discord message: run <code>/link</code> in the
							<a class="text-link" href={DISCORD_URL} target="_blank" rel="noopener noreferrer">
								Mr. Mythical Discord
							</a>.
						</span>
					{/if}
				</div>
			</div>

			{#if viewer.owner}
				<form
					class="owner-row"
					method="POST"
					action="?/setHidden"
					use:enhance={formResult((d) => (d.hidden ? 'Page hidden.' : 'Page visible again.'))}
				>
					<span class="owner-label">Visibility</span>
					<div class="owner-body">
						<span class="muted">
							{viewer.hidden
								? 'Hidden: only you can see this page.'
								: 'Public: anyone can see this page, and it can appear in search and rankings.'}
						</span>
						<input type="hidden" name="hidden" value={viewer.hidden ? '0' : '1'} />
						<button class="btn btn-quiet" type="submit">
							{viewer.hidden ? 'Show page' : 'Hide page'}
						</button>
					</div>
				</form>

				{#if viewer.alts.length > 0}
					<div class="owner-row">
						<span class="owner-label">Your alts</span>
						<ul class="alts">
							{#each viewer.alts as alt (alt.href)}
								<li>
									<a class="chip" href={alt.href} title={alt.realmName}>
										<span
											class="class-dot"
											style={`background: ${classColorVar(alt.className, 'currentColor')};`}
											aria-hidden="true"
										></span>
										{alt.name}
									</a>
								</li>
							{/each}
						</ul>
					</div>
				{/if}
			{/if}
		</section>
	{/if}

	<!-- Next up -->
	<section class="section" aria-labelledby="next-heading">
		<h2 id="next-heading" class="section-title">Next up</h2>
		<ul class="next-list">
			<li class="next-item">
				<span class="next-kind">Keys</span>
				<p class="next-text">
					{#if profile.data.mythicPlusUnavailable}
						Battle.net did not return the Mythic+ score just now. Refresh in a minute.
					{:else if !profile.data.hasMythicPlus}
						No Mythic+ runs this season yet. Any timed +2 adds score.
					{:else if firstStep}
						Run <strong>{firstStep.dungeon} +{firstStep.toLevel}</strong> next for
						<span class="tabular">+{firstStep.gain.toFixed(0)}</span> score.
						{#if plan.reachable}
							{plan.steps.length}
							{plan.steps.length === 1 ? 'key reaches' : 'keys reach'}
							<span class="tabular"><ScoreColor score={milestone}>{milestone}</ScoreColor></span>.
						{/if}
					{:else}
						Every dungeon is at the highest level the planner covers.
					{/if}
				</p>
			</li>
			<li class="next-item">
				<span class="next-kind">Gear</span>
				<p class="next-text">
					{#if farmLoading}
						<span class="muted">Scoring season loot…</span>
					{:else if topPick}
						Farm <strong>{topPick.encounterName}</strong>
						<!-- eslint-disable-next-line svelte/no-useless-mustaches -- Svelte trims a plain space at the start of a block -->
						<span class="muted">({topPick.instanceName})</span> first.{#if topPick.item}{' '}
							Best drop: {topPick.item.name},
							<span class="tabular">{formatDelta(topPick.bestDps)}</span> DPS.{/if}
					{:else if farm?.kind === 'unavailable'}
						<span class="muted">{farm.reason}</span>
					{:else}
						No season drop beats the current gear on the {farm?.kind === 'ok' ? farm.track : 'Hero'}
						track.
					{/if}
				</p>
			</li>
			{#if data.title}
				<li class="next-item">
					<span class="next-kind">Title</span>
					<p class="next-text">
						{#if data.title.inRange}
							Above the season title cutoff of
							<span class="tabular">
								<ScoreColor score={data.title.cutoff}>{titleScore(data.title.cutoff)}</ScoreColor>
							</span>, the top 0.1% in
							{regionLabel}. Stay there until the season ends.
						{:else}
							<!-- Rounded up: a gap of 0.3 is '1 below', never '0' while not in range. -->
							<span class="tabular">{gapScore(data.title.gap)}</span>
							below the season title cutoff of
							<span class="tabular">
								<ScoreColor score={data.title.cutoff}>{titleScore(data.title.cutoff)}</ScoreColor>
							</span>{#if data.title.projectedGap !== null && data.title.projectedGap > 0}, about <span
									class="tabular"
								>
									{gapScore(data.title.projectedGap)}
								</span> below where it is heading{:else if data.title.projectedGap !== null}, but
								above where it is heading{/if}.
						{/if}
						<a class="next-link" href={`/week?region=${key.region}`} data-track-label="week">
							Title cutoff this week
						</a>
					</p>
				</li>
			{/if}
			<li class="next-item">
				<span class="next-kind">Fixes</span>
				<p class="next-text">
					{#if fixes.length === 0}
						All enchants and gems are in place.
					{:else}
						{#if enchantFixes.length > 0}
							Missing enchant on {enchantFixes.map((f) => f.slotLabel.toLowerCase()).join(', ')}.
						{/if}
						{#if socketFixes.length > 0}
							{socketFixes.reduce((n, f) => n + f.count, 0)} empty gem
							{socketFixes.reduce((n, f) => n + f.count, 0) === 1 ? 'socket' : 'sockets'}
							({socketFixes.map((f) => f.slotLabel.toLowerCase()).join(', ')}).
						{/if}
					{/if}
				</p>
			</li>
		</ul>
	</section>

	<!-- Mythic+ -->
	<section class="section" aria-labelledby="mplus-heading">
		<div class="section-head">
			<h2 id="mplus-heading" class="section-title">Mythic+ dungeons</h2>
			{#if pace}
				<p class="section-note tabular">
					+{pace.perWeek.toFixed(0)} a week on average: about {pace.weeksToMilestone}
					{pace.weeksToMilestone === 1 ? 'week' : 'weeks'} to
					<ScoreColor score={milestone}>{milestone}</ScoreColor>.
				</p>
			{/if}
		</div>
		<div class="table-wrap">
			<table class="data-table tabular">
				<thead>
					<tr>
						<th scope="col">Dungeon</th>
						<th scope="col" class="num">Best</th>
						<th scope="col" class="num col-score">Score</th>
						<th scope="col" class="num">Next</th>
						<th scope="col" class="num">Gain</th>
					</tr>
				</thead>
				<tbody>
					{#each rows as row (row.dungeon)}
						<tr>
							<th scope="row">{row.dungeon}</th>
							<td class="num">
								{#if row.level === 0}
									<span class="muted">—</span>
								{:else}
									+{row.level}{#if row.upgrades === 0}
										<span class="muted over-time">over time</span>
									{:else if row.upgrades > 1}
										<span class="chests" aria-hidden="true">{'★'.repeat(row.upgrades)}</span><span
											class="sr-only"
										>
											, {row.upgrades} chests
										</span>
									{/if}
								{/if}
							</td>
							<td class="num col-score">{row.score > 0 ? row.score.toFixed(0) : '—'}</td>
							<td class="num">{row.nextLevel ? `+${row.nextLevel}` : '—'}</td>
							<td class="num gain">{row.nextGain > 0 ? `+${row.nextGain.toFixed(0)}` : '—'}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		<p class="footnote">
			Next key is the lowest level that beats your best run when timed. Faster clears score slightly
			more. The Mythic+ score is coloured on Raider.IO's scale.
		</p>
		{#if history.length >= 2}
			<div class="history">
				<h3 class="sub-title">Score by week</h3>
				<ScoreHistoryChart weeks={history} target={milestone} />
			</div>
		{/if}
	</section>

	<!-- Gear -->
	<section class="section" aria-labelledby="gear-heading">
		<div class="section-head">
			<h2 id="gear-heading" class="section-title">Gear</h2>
			<a class="text-link" href={gearingLink} data-track-label="gearing">Open full farm priority</a>
		</div>

		<div class="gear-grid">
			<div>
				<h3 class="sub-title">What to farm first</h3>
				{#if farmLoading}
					<p class="muted">Scoring season loot against this character's gear…</p>
				{:else if farm?.kind === 'ok' && farm.picks.length > 0}
					<ol class="farm-list">
						{#each farm.picks as pick, i (pick.encounterName + pick.instanceName)}
							<li class="farm-item">
								<span class="farm-rank tabular">{i + 1}</span>
								<div class="farm-copy">
									<p class="farm-boss">{pick.encounterName}</p>
									<p class="muted">
										<!-- eslint-disable-next-line svelte/no-useless-mustaches -- Svelte trims the leading space of a block -->
										{pick.instanceName}{#if pick.item}{' · '}best drop {pick.item.name} ({pick.item.slotLabel.toLowerCase()}){/if}
									</p>
								</div>
								<span class="farm-gain tabular">{formatDelta(pick.bestDps)} DPS</span>
							</li>
						{/each}
					</ol>
					<p class="footnote">
						Bosses ranked by the average value of their drops, as single swaps against current gear
						at the {farm.track} track. The full page plans whole loadouts.
					</p>
				{:else if farm?.kind === 'unavailable'}
					<p class="muted">{farm.reason}</p>
				{:else}
					<p class="muted">
						No season drop beats the current gear on the {farm?.kind === 'ok' ? farm.track : 'Hero'}
						track.
					</p>
				{/if}
			</div>

			<div>
				<h3 class="sub-title">Equipped</h3>
				{#if tier}
					<p class="tier-line" class:tier-line--done={tier.count >= tier.needed}>
						<span class="tabular">Tier set {tier.count}/5</span>
						{#if tier.count >= tier.needed}
							· set bonus active
						{:else}
							· {tier.needed - tier.count} more for the {tier.needed}-piece bonus{#if tier.missingSlots.length > 0}{` (open: ${tier.missingSlots.join(', ')})`}{/if}
						{/if}
					</p>
				{/if}
				<ul class="gear-list">
					{#each armory.equipped as piece (piece.slot)}
						{@const slotFixes = fixesBySlot.get(piece.slot) ?? []}
						<li class="gear-item">
							<span class="gear-slot">{SLOT_LABELS[piece.slot] ?? piece.slot}</span>
							<span class="gear-name">{piece.name}</span>
							<span class="gear-ilvl tabular">{piece.itemLevel}</span>
							{#if slotFixes.length > 0}
								<span class="gear-flags">
									{#each slotFixes as fix (fix.issue)}
										<span class="flag">
											{fix.issue === 'missing_enchant'
												? 'No enchant'
												: `${fix.count} empty ${fix.count === 1 ? 'socket' : 'sockets'}`}
										</span>
									{/each}
								</span>
							{/if}
						</li>
					{/each}
				</ul>
			</div>
		</div>

		{#if viewer.owner}
			<!-- Its inputs are saved per character; +page.svelte rebuilds this
			     whole view for each character, so the planner starts fresh too. -->
			<OwnerGearPlanner
				{gameData}
				character={armory as ArmoryCharacterResponse}
				storageKey={characterId}
			/>
		{/if}
	</section>

	<!-- Raid -->
	{#if data.raids.length > 0}
		<section class="section" aria-labelledby="raid-heading">
			<h2 id="raid-heading" class="section-title">Raid</h2>
			{#each data.raids as raid (raid.name)}
				<div class="raid">
					<div class="raid-head">
						<h3 class="raid-name">{raid.name}</h3>
						<ul class="raid-modes tabular">
							{#each raid.modes as mode (mode.difficulty)}
								<li class:muted={mode.completed === 0}>
									{mode.label}
									<strong>{mode.completed}/{mode.total}</strong>
								</li>
							{/each}
						</ul>
					</div>
					{#if raid.bosses.length > 0}
						<ul class="raid-bosses">
							{#each raid.bosses as boss (boss.name)}
								{@const top = boss.kills.MYTHIC
									? 'Mythic'
									: boss.kills.HEROIC
										? 'Heroic'
										: boss.kills.NORMAL
											? 'Normal'
											: boss.kills.LFR
												? 'LFR'
												: null}
								<li class="raid-boss">
									{#if boss.href}
										<a class="boss-link" href={boss.href}>{boss.name}</a>
									{:else}
										<span>{boss.name}</span>
									{/if}
									<span class:muted={!top}>{top ?? 'Not killed'}</span>
								</li>
							{/each}
						</ul>
						<p class="footnote">
							Boss names link to their damage and death guides: Mythic once Heroic is down,
							otherwise Heroic.
						</p>
					{/if}
				</div>
			{/each}
		</section>
	{/if}

	<!-- Played with -->
	{#if mates.length > 0}
		<section class="section" aria-labelledby="mates-heading">
			<div class="section-head">
				<h2 id="mates-heading" class="section-title">Played with</h2>
				<a class="section-link" href={groupLink} data-track-label="team_group">
					Plan keys with this group
				</a>
			</div>
			<ul class="alts">
				{#each mates as mate (mate.href)}
					<li>
						<a class="chip" href={mate.href}>
							<span
								class="class-dot"
								style={`background: ${classColorVar(mate.className, 'currentColor')};`}
								aria-hidden="true"
							></span>
							{mate.displayName}
							<span class="chip-count tabular">
								{mate.runs.toLocaleString('en-US')}
								{mate.runs === 1 ? 'key' : 'keys'}
							</span>
						</a>
					</li>
				{/each}
			</ul>
			<p class="footnote">
				From the Mythic+ leaderboards of the last few weeks. Only top runs per realm are listed, so
				this is not every key played.
			</p>
		</section>
	{/if}

	<Toaster richColors />
</main>
<Footer />

<style>
	.profile-header {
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
	.next-kind,
	.sub-title,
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

	.name-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
		min-width: 0;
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
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin: 0;
		font-size: 0.9375rem;
		color: hsl(var(--muted-foreground));
	}

	.guild-link {
		color: inherit;
		text-decoration: underline;
		text-decoration-color: hsl(var(--border));
		text-underline-offset: 3px;
	}

	.guild-link:hover {
		text-decoration-color: currentColor;
	}

	.guild-link:focus-visible,
	.ranks-link:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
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
	}

	.ranks {
		margin: 4px 0 0;
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}

	.ranks-link {
		color: inherit;
		text-decoration: underline;
		text-decoration-color: hsl(var(--border));
		text-underline-offset: 3px;
	}

	.ranks-link:hover {
		color: hsl(var(--foreground));
		text-decoration-color: currentColor;
	}

	.chip-count {
		margin-left: 8px;
		font-weight: 400;
		color: hsl(var(--muted-foreground));
	}

	.week {
		margin: 6px 0 0;
		font-size: 0.875rem;
		font-weight: 600;
		color: hsl(var(--link));
	}

	.week--down {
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

	.updated {
		margin: 0;
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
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

	.btn:disabled {
		opacity: 0.55;
		cursor: not-allowed;
	}

	.btn:focus-visible,
	.text-link:focus-visible {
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

	.section-link {
		font-size: 0.875rem;
		font-weight: 600;
		color: hsl(var(--link));
		text-underline-offset: 3px;
	}

	.section-link:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	.next-list {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.next-item {
		display: grid;
		grid-template-columns: 72px minmax(0, 1fr);
		gap: 16px;
		align-items: baseline;
		padding: 12px 0;
		border-top: 1px solid hsl(var(--border));
	}

	.next-item:first-child {
		border-top: none;
	}

	.next-text {
		margin: 0;
		font-size: 1rem;
		line-height: 1.45;
	}

	.next-link {
		margin-left: 6px;
		font-size: 0.875rem;
		font-weight: 600;
		color: hsl(var(--link));
		white-space: nowrap;
	}

	.muted {
		color: hsl(var(--muted-foreground));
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
		white-space: normal;
	}

	.data-table .num {
		text-align: right;
		padding-right: 0;
		padding-left: 16px;
	}

	.gain {
		font-weight: 600;
		color: hsl(var(--link));
	}

	.over-time {
		margin-left: 6px;
	}

	.chests {
		margin-left: 4px;
		font-size: 0.75rem;
		color: hsl(var(--link));
	}

	.footnote {
		margin: 10px 0 0;
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}

	.history {
		margin-top: 20px;
	}

	.hidden-banner {
		margin: 12px 0 0;
		padding: 10px 14px;
		border-radius: 6px;
		background: hsl(var(--muted));
		font-size: 0.875rem;
	}

	.owner {
		padding: 8px 0;
		border-bottom: 1px solid hsl(var(--border));
	}

	.owner-row {
		display: grid;
		grid-template-columns: 96px minmax(0, 1fr);
		gap: 16px;
		align-items: center;
		padding: 8px 0;
		font-size: 0.9375rem;
	}

	.owner-label {
		font-size: 0.75rem;
		font-weight: 500;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: hsl(var(--muted-foreground));
	}

	.owner-body,
	.owner-body form {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
	}

	.control {
		min-height: 40px;
		padding: 6px 10px;
		border: 1px solid hsl(var(--border));
		border-radius: 6px;
		background: hsl(var(--background));
		color: hsl(var(--foreground));
		font-size: 0.9375rem;
	}

	.control--short {
		width: 96px;
	}

	.btn-quiet {
		border-color: transparent;
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.alts {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		list-style: none;
		margin: 0;
		padding: 0;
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

	.class-dot {
		width: 8px;
		height: 8px;
		margin-right: 6px;
		border-radius: 999px;
		box-shadow: 0 0 0 1px hsl(var(--border));
	}

	.chip:hover {
		border-color: hsl(var(--foreground));
	}

	.tier-line {
		margin: 0 0 10px;
		font-size: 0.875rem;
		color: hsl(var(--muted-foreground));
	}

	.tier-line--done {
		color: hsl(var(--link));
		font-weight: 600;
	}

	.raid + .raid {
		margin-top: 24px;
	}

	.raid-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
		margin-bottom: 8px;
	}

	.raid-name {
		font-family: var(--font-heading);
		font-size: 1.0625rem;
		font-weight: 600;
		margin: 0;
	}

	.raid-modes {
		display: flex;
		gap: 16px;
		flex-wrap: wrap;
		list-style: none;
		margin: 0;
		padding: 0;
		font-size: 0.875rem;
	}

	.raid-bosses {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
		gap: 0 32px;
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.raid-boss {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		padding: 8px 0;
		border-top: 1px solid hsl(var(--border));
		font-size: 0.9375rem;
	}

	.boss-link {
		color: hsl(var(--foreground));
		text-decoration: underline;
		text-decoration-color: hsl(var(--border));
		text-underline-offset: 3px;
	}

	.boss-link:hover {
		text-decoration-color: currentColor;
	}

	.text-link {
		color: hsl(var(--link));
		font-size: 0.875rem;
		font-weight: 500;
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.gear-grid {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr);
		gap: clamp(20px, 4vw, 48px);
	}

	.sub-title {
		margin-bottom: 10px;
	}

	.farm-list,
	.gear-list {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.farm-item {
		display: grid;
		grid-template-columns: 24px minmax(0, 1fr) auto;
		gap: 12px;
		align-items: baseline;
		padding: 10px 0;
		border-top: 1px solid hsl(var(--border));
	}

	.farm-item:first-child {
		border-top: none;
	}

	.farm-rank {
		font-weight: 700;
		color: hsl(var(--muted-foreground));
	}

	.farm-copy p {
		margin: 0;
	}

	.farm-copy .muted {
		font-size: 0.8125rem;
	}

	.farm-boss {
		font-weight: 600;
	}

	.farm-gain {
		font-weight: 600;
		color: hsl(var(--link));
		white-space: nowrap;
	}

	.gear-item {
		display: grid;
		grid-template-columns: 88px minmax(0, 1fr) auto;
		gap: 4px 12px;
		align-items: baseline;
		padding: 8px 0;
		border-top: 1px solid hsl(var(--border));
		font-size: 0.9375rem;
	}

	.gear-item:first-child {
		border-top: none;
	}

	.gear-slot {
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}

	.gear-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.gear-ilvl {
		font-weight: 600;
	}

	.gear-flags {
		grid-column: 2 / -1;
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}

	.flag {
		font-size: 0.75rem;
		font-weight: 600;
		padding: 2px 8px;
		border-radius: 999px;
		background: hsl(var(--destructive) / 0.12);
		color: hsl(var(--destructive));
	}

	@media (max-width: 800px) {
		.gear-grid {
			grid-template-columns: 1fr;
		}
	}

	@media (max-width: 560px) {
		.col-score {
			display: none;
		}

		.data-table .num {
			padding-left: 10px;
		}

		.score-block {
			text-align: left;
		}

		.next-item,
		.owner-row {
			grid-template-columns: 1fr;
			gap: 4px;
		}
	}
</style>
