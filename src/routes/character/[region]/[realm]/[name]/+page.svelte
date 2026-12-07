<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { Toaster, toast } from 'svelte-sonner';
	import LinkIcon from '@lucide/svelte/icons/link';
	import RefreshIcon from '@lucide/svelte/icons/refresh-cw';
	import SEO from '../../../../../components/seo.svelte';
	import Footer from '../../../../../components/layout/footer.svelte';
	import { getClassColor } from '$lib/ui/classColors';
	import { track } from '$lib/analytics/client';
	import { logClientError } from '$lib/clientLog';
	import { planKeysForGoal } from '$lib/calculations/goalPlan';
	import { memberKey } from '$lib/calculations/teamPlan';
	import {
		dungeonRows,
		findGearFixes,
		nextMilestone,
		SLOT_LABELS,
		type GearFix
	} from '$lib/calculations/characterProfile';
	import { formatDelta } from '$lib/gearing/model';
	import type { FarmPicksResult } from '$lib/gearing/farmPicks';
	import type { TierSummary } from '$lib/gearing/tierSummary';
	import ScoreHistoryChart from '../../../../../components/character/scoreHistoryChart.svelte';
	import type { ArmoryCharacterResponse } from '$lib/gearing/armory';

	let { data } = $props();

	const profile = $derived(data.profile);
	const armory = $derived(profile.data.armory);
	const score = $derived(profile.data.score);
	const runs = $derived(profile.data.runs);
	const key = $derived(profile.key);

	const classColor = $derived(getClassColor(armory.characterClass, 'inherit'));
	const specLine = $derived(
		[armory.activeSpec, armory.characterClass].filter(Boolean).join(' ') || 'Unknown spec'
	);
	const realmName = $derived(armory.realm);
	const regionLabel = $derived(key.region.toUpperCase());

	const milestone = $derived(nextMilestone(score));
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
		const map = new Map<string, GearFix[]>();
		for (const fix of fixes) map.set(fix.slot, [...(map.get(fix.slot) ?? []), fix]);
		return map;
	});

	const history = $derived(profile.history);
	const pace = $derived.by(() => {
		// Needs a few weeks of history before a pace means anything.
		if (history.length < 3) return null;
		const first = history[0];
		const last = history[history.length - 1];
		const weeks = history.length - 1;
		const perWeek = (last.score - first.score) / weeks;
		if (perWeek <= 0) return null;
		return { perWeek, weeksToMilestone: Math.ceil((milestone - score) / perWeek) };
	});

	const teamLink = $derived(`/team?m=${encodeURIComponent(memberKey(key))}`);
	const calculatorLink = $derived(
		`/rating-calculator?${new URLSearchParams({ char: armory.name, region: key.region, realm: key.realm })}`
	);
	const gearingLink = $derived(
		`/gearing?${new URLSearchParams({ region: key.region, realm: key.realm, name: key.name })}`
	);

	const seoTitle = $derived(
		`${armory.name} (${realmName} ${regionLabel}): Mythic+ score and next keys | Mr. Mythical`
	);
	const seoDescription = $derived(
		profile.data.hasMythicPlus
			? `${armory.name}, ${specLine} on ${realmName} (${regionLabel}): ${score.toFixed(0)} Mythic+ score.` +
					(firstStep
						? ` Next: ${firstStep.dungeon} +${firstStep.toLevel} for +${firstStep.gain.toFixed(0)} score.`
						: '')
			: `${armory.name}, ${specLine} on ${realmName} (${regionLabel}). Mythic+ plan, gear fixes and what to farm next.`
	);

	// ---- Freshness -----------------------------------------------------------

	let now = $state(Date.now());
	let refreshing = $state(false);
	const ageMs = $derived(now - new Date(profile.fetchedAt).getTime());
	const canRefresh = $derived(ageMs >= data.refreshAfterMs);

	function ago(ms: number): string {
		const minutes = Math.floor(ms / 60000);
		if (minutes < 1) return 'just now';
		if (minutes < 60) return `${minutes} min ago`;
		const hours = Math.floor(minutes / 60);
		if (hours < 24) return `${hours} h ago`;
		const days = Math.floor(hours / 24);
		return `${days} ${days === 1 ? 'day' : 'days'} ago`;
	}

	function shortDate(iso: string): string {
		return new Date(iso).toLocaleDateString(undefined, {
			weekday: 'short',
			day: 'numeric',
			month: 'short'
		});
	}

	// ---- Farm picks (browser only: the DPS model loads after the page) ------------

	let farm = $state<FarmPicksResult | null>(null);
	let tier = $state<TierSummary | null>(null);
	let farmLoading = $state(true);

	async function loadFarmPicks() {
		try {
			const [{ loadGearingGameData }, { computeFarmPicks }, { tierSummary }] = await Promise.all([
				import('$lib/gearing/loadGameData'),
				import('$lib/gearing/farmPicks'),
				import('$lib/gearing/tierSummary')
			]);
			const gameData = await loadGearingGameData();
			tier = tierSummary(armory.characterClass, armory.equipped);
			farm = computeFarmPicks(gameData, armory as ArmoryCharacterResponse);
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
		// Start the heavy gear model once the page has painted.
		const idle = window.setTimeout(() => void loadFarmPicks(), 300);
		return () => {
			window.clearInterval(timer);
			window.clearTimeout(idle);
		};
	});
</script>

<SEO title={seoTitle} description={seoDescription} />

<main class="container mx-auto px-4 py-8">
	<!-- Header -->
	<header class="profile-header">
		<div class="identity">
			<p class="eyebrow">{regionLabel} · {realmName}</p>
			<h1 class="name" style={`color: ${classColor};`}>{armory.name}</h1>
			<p class="meta">
				<span>{specLine}</span>
				{#if armory.guild}
					<span aria-hidden="true">·</span>
					<span>&lt;{armory.guild.name}&gt;</span>
				{/if}
				{#if armory.equippedItemLevel}
					<span aria-hidden="true">·</span>
					<span class="tabular">{armory.equippedItemLevel} item level</span>
				{/if}
			</p>
		</div>
		<div class="score-block">
			<p class="score-label">Mythic+ score</p>
			<p class="score tabular">{profile.data.hasMythicPlus ? score.toFixed(0) : '—'}</p>
			{#if profile.week}
				<p class="week tabular" class:week--down={profile.week.gain < 0}>
					{profile.week.gain > 0 ? '+' : ''}{profile.week.gain.toFixed(0)} since {shortDate(
						profile.week.since
					)}
				</p>
			{/if}
		</div>
	</header>

	<div class="toolbar">
		<p class="updated">
			Updated {ago(ageMs)}{#if profile.stale}
				· Battle.net did not respond, so this is the last saved copy{/if}
		</p>
		<div class="actions">
			<form
				method="POST"
				action="?/refresh"
				use:enhance={() => {
					refreshing = true;
					return async ({ result, update }) => {
						await update();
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
					title={canRefresh ? 'Fetch the latest data' : 'Data is less than 5 minutes old'}
				>
					<RefreshIcon class="h-4 w-4" />
					{refreshing ? 'Refreshing…' : 'Refresh'}
				</button>
			</form>
			<a class="btn btn-ghost" href={teamLink}>Plan with my group</a>
			<a class="btn btn-ghost" href={calculatorLink}>Open in calculator</a>
			<button type="button" class="btn btn-ghost" onclick={copyLink}>
				<LinkIcon class="h-4 w-4" />
				Copy link
			</button>
		</div>
	</div>

	<!-- Next up -->
	<section class="section" aria-labelledby="next-heading">
		<h2 id="next-heading" class="section-title">Next up</h2>
		<ul class="next-list">
			<li class="next-item">
				<span class="next-kind">Keys</span>
				<p class="next-text">
					{#if !profile.data.hasMythicPlus}
						No Mythic+ runs this season yet. Any timed +2 adds score.
					{:else if firstStep}
						Run <strong>{firstStep.dungeon} +{firstStep.toLevel}</strong> next for
						<span class="tabular">+{firstStep.gain.toFixed(0)}</span> score.
						{#if plan.reachable}
							{plan.steps.length}
							{plan.steps.length === 1 ? 'key reaches' : 'keys reach'}
							<span class="tabular">{milestone}</span>.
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
						<span class="muted">({topPick.instanceName})</span> first.{#if topPick.item}{' '}
							Best drop: {topPick.item.name},
							<span class="tabular">{formatDelta(topPick.bestDps)}</span> DPS.{/if}
					{:else if farm?.kind === 'unavailable'}
						<span class="muted">{farm.reason}</span>
					{:else}
						No season drop beats the current gear on the Hero track.
					{/if}
				</p>
			</li>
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
					{pace.weeksToMilestone === 1 ? 'week' : 'weeks'} to {milestone}.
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
										<span class="chests" aria-label={`${row.upgrades} chests`}
											>{'★'.repeat(row.upgrades)}</span
										>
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
			more.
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
			<a class="text-link" href={gearingLink}>Open full farm priority</a>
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
					<p class="muted">No season drop beats the current gear on the Hero track.</p>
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

		.next-item {
			grid-template-columns: 1fr;
			gap: 4px;
		}
	}
</style>
