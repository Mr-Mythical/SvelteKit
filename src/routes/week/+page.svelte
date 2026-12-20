<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { signIn } from '$lib/auth/client';
	import SEO from '../../components/seo.svelte';
	import Footer from '../../components/layout/footer.svelte';
	import ResetCountdowns from '../../components/week/resetCountdowns.svelte';
	import TitleCutoffChart from '../../components/week/titleCutoffChart.svelte';
	import ScoreColor from '../../components/scoreColor.svelte';
	import { PAGE_SEO } from '$lib/data/seoCopy';
	import { TITLE_REGIONS, titleStanding, type TitleRegion } from '$lib/calculations/titleCutoff';
	import { clockTime } from '$lib/calculations/mythicWeek';
	import { classColorVar } from '$lib/ui/classColors';
	import { account, loadAccount } from '$lib/account/accountStore.svelte';
	import { track } from '$lib/analytics/client';
	import { longDate } from '$lib/ui/dates';
	import { hideBrokenImages } from '$lib/actions/hideBrokenImages';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const REGION_NAMES: Record<TitleRegion, string> = {
		us: 'the Americas and Oceania',
		eu: 'Europe',
		kr: 'Korea',
		tw: 'Taiwan'
	};

	const summary = $derived(data.summary);
	const region = $derived(summary.region);
	const title = $derived(summary.title);
	const trend = $derived(title?.trend ?? null);
	const signedIn = $derived(Boolean(page.data.session?.user));

	onMount(() => {
		if (page.data.session?.user) void loadAccount();
	});

	const one = (n: number) =>
		n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 1 });
	const whole = (n: number) => Math.round(n).toLocaleString('en-US');
	// Rounded up, so a character still short of the cutoff never reads '0 to go'.
	const wholeUp = (n: number) => Math.ceil(n).toLocaleString('en-US');
	const signed = (n: number) => `${n >= 0 ? '+' : '−'}${one(Math.abs(n))}`;
	// British date order ('Tue 15 Dec'), like the rest of the site.
	const day = (iso: string) => longDate(iso);
	const percent = (share: number) =>
		`${(share * 100).toLocaleString('en-US', { maximumFractionDigits: share < 0.01 ? 2 : 1 })}%`;

	const projectionLabel = $derived(
		trend?.projected == null
			? null
			: trend.toSeasonEnd
				? `At season end (${day(trend.projectedAt)})`
				: `Projected by ${day(trend.projectedAt)}`
	);

	/** The account's characters in this region with a score, against the cutoff. */
	const standings = $derived.by(() => {
		if (!trend || !account.summary) return null;
		return account.summary.characters
			.filter((c) => c.region === region && c.score !== null)
			.slice(0, 5)
			.map((c) => ({ ...c, standing: titleStanding(c.score ?? 0, trend) }));
	});
	const otherRegions = $derived(
		account.summary
			? [
					...new Set(
						account.summary.characters
							.filter((c) => c.region !== region && c.score !== null)
							.map((c) => c.region)
					)
				].filter((r): r is TitleRegion => (TITLE_REGIONS as readonly string[]).includes(r))
			: []
	);
</script>

<SEO title={PAGE_SEO.week.title} description={PAGE_SEO.week.description} />

<main class="container mx-auto px-4 py-8">
	<header class="page-header">
		<p class="page-eyebrow">This week in Mythic+</p>
		<h1 class="page-title">Affixes, the title race and the week's highest keys.</h1>
		<p class="page-lede">
			What this week's reset brought in {REGION_NAMES[region]}, how far the season title is, and the
			hardest keys timed since the reset.
		</p>
		<nav class="regions" aria-label="Region">
			{#each TITLE_REGIONS as r (r)}
				<a
					class="region-link"
					href={`/week?region=${r}`}
					aria-current={r === region ? 'page' : undefined}
					data-sveltekit-reset="false"
				>
					{r.toUpperCase()}
				</a>
			{/each}
		</nav>
		<ResetCountdowns resets={summary.resets} selected={region} />
	</header>

	<section class="section" aria-labelledby="affixes-heading">
		<h2 class="section-title" id="affixes-heading">This week's affixes</h2>
		{#if summary.affixes}
			<ul class="affixes" use:hideBrokenImages>
				{#each summary.affixes as affix (affix.id)}
					<li class="affix">
						{#if affix.iconUrl}
							<img class="affix-icon" src={affix.iconUrl} alt="" width="40" height="40" />
						{/if}
						<div class="affix-text">
							{#if affix.wowheadUrl}
								<a class="affix-name" href={affix.wowheadUrl} rel="noopener" target="_blank">
									{affix.name}
								</a>
							{:else}
								<span class="affix-name">{affix.name}</span>
							{/if}
							{#if affix.description}
								<p class="affix-desc">{affix.description}</p>
							{/if}
						</div>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="muted">
				This week's affixes can't be loaded right now. Try again in a few minutes.
			</p>
		{/if}
	</section>

	<section class="section" aria-labelledby="title-heading">
		<h2 class="section-title" id="title-heading">Season title cutoff</h2>
		{#if title && trend}
			<p class="section-lede">
				The title goes to the top 0.1% of Mythic+ scores in {REGION_NAMES[region]} when the season ends.
				This is where that line is now.
			</p>
			<dl class="tiles">
				<div class="tile">
					<dt>Title cutoff</dt>
					<dd class="tile-value">
						<ScoreColor score={trend.current}>{one(trend.current)}</ScoreColor>
					</dd>
					{#if trend.thisWeek !== null}
						<dd class="tile-note">{signed(trend.thisWeek)} since the reset</dd>
					{/if}
				</div>
				{#if projectionLabel && trend.projected !== null}
					<div class="tile">
						<dt>{projectionLabel}</dt>
						<dd class="tile-value">
							<ScoreColor score={trend.projected}>{whole(trend.projected)}</ScoreColor>
						</dd>
						{#if trend.perWeek !== null}
							<dd class="tile-note">{signed(trend.perWeek)} a week lately</dd>
						{/if}
					</div>
				{/if}
				<div class="tile">
					<dt>Players above it</dt>
					<dd class="tile-value">{whole(title.cutoffs.title.players)}</dd>
					<dd class="tile-note">of {whole(title.cutoffs.population)} with a score</dd>
				</div>
				{#if title.cutoffs.top1}
					<div class="tile">
						<dt>Top 1%</dt>
						<dd class="tile-value">
							<ScoreColor score={title.cutoffs.top1.score}>
								{one(title.cutoffs.top1.score)}
							</ScoreColor>
						</dd>
						<dd class="tile-note">{whole(title.cutoffs.top1.players)} players</dd>
					</div>
				{/if}
			</dl>

			<div class="mine" aria-live="polite">
				{#if !signedIn}
					<p class="muted">
						<button
							class="text-btn"
							type="button"
							onclick={() => {
								track('sign_in_click', 'week');
								void signIn('battlenet');
							}}
						>
							Sign in with Battle.net
						</button> to see how far your characters are from the title.
					</p>
				{:else if standings && standings.length > 0}
					<h3 class="sub-title">Your characters</h3>
					<ul class="standings">
						{#each standings as c (c.href)}
							<li class="standing">
								<a class="standing-name" href={c.href}>
									<span
										class="class-dot"
										style={`background: ${classColorVar(c.className, 'currentColor')};`}
										aria-hidden="true"
									></span>
									{c.name}
								</a>
								<span class="standing-score">
									<ScoreColor score={c.score}>{one(c.score ?? 0)}</ScoreColor>
								</span>
								<span class="standing-gap">
									{#if c.standing.inRange}
										Above the cutoff today
									{:else}
										{one(c.standing.gap)} to go{c.standing.projectedGap !== null
											? `, about ${wholeUp(c.standing.projectedGap)} by the projection`
											: ''}
									{/if}
								</span>
							</li>
						{/each}
					</ul>
				{:else if standings}
					<p class="muted">
						You have no characters with a Mythic+ score in {region.toUpperCase()}.
						{#each otherRegions as r (r)}
							<a
								class="page-link other-region"
								href={`/week?region=${r}`}
								data-sveltekit-reset="false"
							>
								See {r.toUpperCase()}
							</a>
						{/each}
					</p>
				{/if}
			</div>

			<!-- With no history and no projection there is nothing to draw. -->
			{#if title.cutoffs.history.length > 0 || trend.projected !== null}
				<TitleCutoffChart
					history={title.cutoffs.history}
					projection={trend.projected !== null
						? { at: trend.projectedAt, score: trend.projected }
						: null}
					label={`Title cutoff in ${region.toUpperCase()}`}
				/>
			{/if}
			<p class="fine-print">
				The projection is a straight line through the last two weeks. Cutoffs often climb faster
				near the end of a season, so plan for a little more. Cutoffs from Raider.IO{title.cutoffs
					.updatedAt
					? `, updated ${day(title.cutoffs.updatedAt)}`
					: ''}.
			</p>

			{#if title.cutoffs.milestones.length > 0}
				<h3 class="sub-title">Season achievements</h3>
				<table class="milestones">
					<thead>
						<tr>
							<th scope="col">Achievement</th>
							<th scope="col">Score</th>
							<th scope="col">Players</th>
							<th scope="col">Share</th>
						</tr>
					</thead>
					<tbody>
						{#each title.cutoffs.milestones as m (m.name)}
							<tr>
								<th scope="row">{m.name}</th>
								<td><ScoreColor score={m.score}>{whole(m.score)}</ScoreColor></td>
								<td>{whole(m.players)}</td>
								<td>{percent(m.share)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			{/if}
		{:else}
			<p class="muted">The title cutoff can't be loaded right now. Try again in a few minutes.</p>
		{/if}
	</section>

	<section class="section" aria-labelledby="keys-heading">
		<h2 class="section-title" id="keys-heading">Highest keys this week</h2>
		<p class="section-lede">
			Timed keys on Blizzard's leaderboards for {REGION_NAMES[region]} since the reset on {day(
				summary.weekStart
			)}. Highest first, then the most time to spare.
		</p>
		{#if summary.topRuns === null}
			<p class="muted">The keys can't be loaded right now. Try again in a few minutes.</p>
		{:else if summary.topRuns.length === 0}
			<p class="muted">
				No timed keys found yet this week. The leaderboards fill in over the hours after the reset.
			</p>
		{:else}
			<ol class="runs">
				{#each summary.topRuns as run, i (run.id)}
					<li class="run">
						<span class="run-rank">{i + 1}</span>
						<div class="run-key">
							<span class="run-level">+{run.level}</span>
							<span class="run-dungeon">{run.dungeon}</span>
						</div>
						<div class="run-time">
							<span
								class="chest"
								title={`Timed with ${run.upgrades} upgrade${run.upgrades === 1 ? '' : 's'}`}
							>
								+{run.upgrades}<span class="sr-only">
									{run.upgrades === 1 ? ' upgrade' : ' upgrades'}
								</span>
							</span>
							{clockTime(run.durationMs)} of {clockTime(run.timerMs)}
							<span class="run-day">{day(run.completedAt)}</span>
						</div>
						<ul class="members" aria-label="Group">
							{#each run.members as m (m.href)}
								<li>
									<a
										class="member"
										href={m.href}
										title={[[m.specName, m.className].filter(Boolean).join(' '), m.realmName]
											.filter(Boolean)
											.join(', ')}
									>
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
					</li>
				{/each}
			</ol>
		{/if}
	</section>
</main>
<Footer />

<style>
	.page-header {
		display: flex;
		flex-direction: column;
		gap: 12px;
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
	.section-lede {
		font-family: var(--font-body);
		font-size: 0.9375rem;
		line-height: 1.6;
		color: hsl(var(--muted-foreground));
		margin: 0;
	}

	.section-lede {
		max-width: 72ch;
		margin-bottom: 16px;
	}

	.page-link {
		color: hsl(var(--link));
		font-weight: 600;
	}

	.other-region {
		margin-left: 8px;
	}

	.regions {
		display: inline-flex;
		width: fit-content;
		padding: 3px;
		border: 1px solid hsl(var(--border));
		border-radius: 8px;
		background: hsl(var(--card));
	}

	.region-link {
		padding: 4px 12px;
		border-radius: 6px;
		font-family: var(--font-body);
		font-size: 0.8125rem;
		font-weight: 600;
		letter-spacing: 0.04em;
		color: hsl(var(--muted-foreground));
		text-decoration: none;
	}

	.region-link:hover {
		color: hsl(var(--foreground));
	}

	.region-link[aria-current='page'] {
		background: hsl(var(--background));
		color: hsl(var(--foreground));
		box-shadow: 0 1px 2px hsl(0 0% 0% / 0.12);
	}

	.region-link:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	.section {
		padding: 24px 0;
		border-top: 1px solid hsl(var(--border));
	}

	.section-title {
		font-family: var(--font-heading);
		font-size: 1.25rem;
		font-weight: 700;
		margin: 0 0 8px;
	}

	.sub-title {
		font-family: var(--font-heading);
		font-size: 1rem;
		font-weight: 700;
		margin: 20px 0 8px;
	}

	.muted {
		font-family: var(--font-body);
		font-size: 0.9375rem;
		color: hsl(var(--muted-foreground));
		margin: 0;
	}

	.text-btn {
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		font-weight: 600;
		color: hsl(var(--link));
		cursor: pointer;
	}

	.text-btn:hover {
		text-decoration: underline;
	}

	.affixes {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
		gap: 12px;
	}

	.affix {
		display: flex;
		gap: 12px;
		align-items: flex-start;
	}

	.affix-icon {
		flex: 0 0 auto;
		border-radius: 6px;
		border: 1px solid hsl(var(--border));
	}

	.affix-text {
		min-width: 0;
	}

	.affix-name {
		font-family: var(--font-heading);
		font-weight: 700;
		color: hsl(var(--foreground));
		text-decoration: none;
	}

	a.affix-name:hover {
		text-decoration: underline;
	}

	.affix-desc {
		margin: 2px 0 0;
		font-family: var(--font-body);
		font-size: 0.875rem;
		line-height: 1.5;
		color: hsl(var(--muted-foreground));
	}

	.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 150px), 1fr));
		gap: 8px;
		margin: 0 0 16px;
	}

	.tile {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 12px 14px;
		border: 1px solid hsl(var(--border));
		border-radius: 8px;
		background: hsl(var(--card));
	}

	.tile dt {
		font-family: var(--font-body);
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}

	.tile dd {
		margin: 0;
	}

	.tile-value {
		font-family: var(--font-body);
		font-size: 1.5rem;
		font-weight: 600;
		color: hsl(var(--foreground));
	}

	.tile-note {
		font-family: var(--font-body);
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}

	.mine {
		margin-bottom: 16px;
	}

	.mine .sub-title {
		margin-top: 0;
	}

	.standings {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-family: var(--font-body);
		font-size: 0.9375rem;
	}

	.standing {
		display: grid;
		grid-template-columns: minmax(0, 12rem) 4.5rem minmax(0, 1fr);
		gap: 12px;
		align-items: baseline;
	}

	.standing-name,
	.member {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		font-weight: 600;
		color: hsl(var(--foreground));
		text-decoration: none;
	}

	.standing-name:hover,
	.member:hover {
		text-decoration: underline;
	}

	.standing-score {
		font-variant-numeric: tabular-nums;
		text-align: right;
	}

	.standing-gap {
		color: hsl(var(--muted-foreground));
	}

	.class-dot {
		flex: 0 0 auto;
		width: 8px;
		height: 8px;
		border-radius: 999px;
	}

	.fine-print {
		margin: 8px 0 0;
		max-width: 72ch;
		font-family: var(--font-body);
		font-size: 0.8125rem;
		line-height: 1.5;
		color: hsl(var(--muted-foreground));
	}

	.milestones {
		border-collapse: collapse;
		font-family: var(--font-body);
		font-size: 0.9375rem;
		font-variant-numeric: tabular-nums;
	}

	.milestones th,
	.milestones td {
		padding: 6px 20px 6px 0;
		text-align: left;
		border-bottom: 1px solid hsl(var(--border));
	}

	.milestones thead th {
		font-size: 0.8125rem;
		font-weight: 600;
		color: hsl(var(--muted-foreground));
	}

	.milestones tbody th {
		font-weight: 600;
	}

	.runs {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		font-family: var(--font-body);
		font-size: 0.9375rem;
	}

	.run {
		display: grid;
		grid-template-columns: 2rem minmax(10rem, 14rem) minmax(11rem, 14rem) minmax(0, 1fr);
		gap: 6px 16px;
		align-items: baseline;
		padding: 10px 0;
		border-bottom: 1px solid hsl(var(--border));
	}

	.run-rank {
		color: hsl(var(--muted-foreground));
		font-variant-numeric: tabular-nums;
	}

	.run-key {
		display: flex;
		align-items: baseline;
		gap: 8px;
		min-width: 0;
	}

	.run-level {
		font-family: var(--font-heading);
		font-size: 1.125rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}

	.run-dungeon {
		font-weight: 600;
		min-width: 0;
	}

	.run-time {
		color: hsl(var(--muted-foreground));
		font-variant-numeric: tabular-nums;
	}

	.chest {
		margin-right: 6px;
		font-weight: 700;
		color: hsl(var(--foreground));
	}

	.run-day {
		display: block;
		font-size: 0.8125rem;
	}

	.members {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 4px 14px;
	}

	@media (max-width: 720px) {
		.run {
			grid-template-columns: 2rem minmax(0, 1fr);
		}

		.run-time,
		.members {
			grid-column: 2;
		}

		.run-day {
			display: inline;
			margin-left: 8px;
		}

		.standing {
			grid-template-columns: minmax(0, 1fr) auto;
		}

		.standing-gap {
			grid-column: 1 / -1;
			margin-top: -2px;
			font-size: 0.875rem;
		}
	}
</style>
