<script lang="ts">
	/**
	 * The signed-in home page's first section: the main character's week. Score
	 * and its change since the reset, Great Vault progress, the next three
	 * keys toward the goal or next achievement, the distance to the season
	 * title, and the saved team's best key.
	 */
	import { onMount } from 'svelte';
	import { invalidate } from '$app/navigation';
	import { countdownText, VAULT_THRESHOLDS } from '$lib/calculations/mythicWeek';
	import type { DashboardWeek } from '$lib/calculations/dashboard';
	import { classColorVar } from '$lib/ui/classColors';
	import { shortDate } from '$lib/ui/dates';
	import { accountChanged } from '$lib/account/accountStore.svelte';
	import { logClientError } from '$lib/clientLog';
	import type { Dashboard } from '$lib/account/types';
	import TeamBestKey from './teamBestKey.svelte';
	import ScoreColor from '../scoreColor.svelte';

	let { dashboard }: { dashboard: Dashboard } = $props();

	const main = $derived(dashboard.main);
	const summary = $derived(main?.summary ?? null);

	let now = $state<number | null>(null);
	let switching = $state(false);
	let switchFailed = $state(false);
	let loadingRoster = $state(false);
	let rosterFailed = $state(false);
	/** Spread the first reload over this long after the reset, so open tabs don't all ask at once. */
	const RELOAD_SPREAD_MS = 30_000;
	/** Wait this long between reloads that still bring back the old week. */
	const RELOAD_RETRY_MS = 60_000;
	/** Give up after this many reloads for one reset; the page still works, just with last week's numbers. */
	const MAX_RELOADS = 3;
	/**
	 * Reloads asked for the reset in `reset`. Plain (not $state): the effect
	 * below reads and writes it, and must not re-run because of that.
	 */
	let reload = { reset: '', tries: 0, lastAt: 0, spread: 0 };
	/**
	 * The reset the reloads gave up on, so the note stops promising a load
	 * that will not come. Kept apart from `reload` because the page shows it.
	 */
	let gaveUpOn = $state<string | null>(null);

	onMount(() => {
		now = Date.now();
		const timer = setInterval(() => (now = Date.now()), 60_000);
		return () => clearInterval(timer);
	});

	/** True once the weekly reset shown has passed and the new week is loading. */
	const weekOver = $derived(
		now !== null && summary !== null && now >= Date.parse(summary.week.nextReset)
	);

	// Keys, vault slots and the weekly gain all start again at the reset, so
	// fetch the new week instead of showing last week's numbers. The reset time
	// comes from the server's clock; if this browser's clock runs ahead, the
	// first reload can reach the server just before the reset and bring back
	// the same week, so try again a minute later, a few times at most. Each
	// reload is a full dashboard load, so the first one waits a random few
	// seconds to keep every open tab from asking in the same second.
	$effect(() => {
		if (!weekOver || !summary) return;
		const reset = summary.week.nextReset;
		if (reload.reset !== reset) {
			reload = { reset, tries: 0, lastAt: 0, spread: Math.random() * RELOAD_SPREAD_MS };
		}
		let cancelled = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const schedule = () => {
			if (cancelled || reload.reset !== reset) return;
			if (reload.tries >= MAX_RELOADS) {
				gaveUpOn = reset;
				return;
			}
			const due =
				reload.tries === 0 ? Date.parse(reset) + reload.spread : reload.lastAt + RELOAD_RETRY_MS;
			timer = setTimeout(
				async () => {
					reload.tries += 1;
					reload.lastAt = Date.now();
					try {
						await invalidate('app:dashboard');
					} catch (error) {
						logClientError('home', 'week reload failed', error);
					}
					// New data re-runs this effect, which plans the next try itself.
					// If nothing changed (the load failed), plan it from here.
					schedule();
				},
				Math.max(0, due - Date.now())
			);
		};
		schedule();
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	});

	async function chooseMain(key: string, select?: HTMLSelectElement) {
		switching = true;
		switchFailed = false;
		try {
			const response = await fetch('/api/account/main', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ character: key })
			});
			if (!response.ok) throw new Error(`main ${response.status}`);
			await invalidate('app:dashboard');
		} catch (error) {
			switchFailed = true;
			// The select's value is one-way, so put it back on the main that is
			// still shown, or it would name a character the tiles don't describe.
			if (select && main) select.value = main.key;
			logClientError('home', 'main switch failed', error);
		} finally {
			switching = false;
		}
	}

	async function loadRoster() {
		loadingRoster = true;
		rosterFailed = false;
		try {
			const response = await fetch('/api/my-wow-characters?refresh=1');
			if (!response.ok) throw new Error(`roster ${response.status}`);
			accountChanged();
			await invalidate('app:dashboard');
		} catch (error) {
			rosterFailed = true;
			logClientError('home', 'roster load failed', error);
		} finally {
			loadingRoster = false;
		}
	}

	const one = (n: number) =>
		n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 1 });
	const whole = (n: number) => Math.round(n).toLocaleString('en-US');
	const signed = (n: number) => `${n >= 0 ? '+' : '−'}${one(Math.abs(n))}`;
	/** Goal progress as a whole percent, never 100 before the goal is reached. */
	const percent = (progress: number) => Math.min(100, Math.max(0, Math.floor(progress * 100)));

	function vaultNote(week: DashboardWeek): string {
		const slots = week.vaultLevels.map((level) => `+${level}`).join(', ');
		const need = VAULT_THRESHOLDS.find((n) => n > week.keys);
		if (need === undefined) return `All three slots: ${slots}`;
		const more = need - week.keys;
		const slot = VAULT_THRESHOLDS.indexOf(need) + 1;
		const next = `${more} more ${more === 1 ? 'key' : 'keys'} for slot ${slot}`;
		return slots ? `${next} · now ${slots}` : next;
	}
</script>

<section class="dash" class:busy={switching} aria-labelledby="dash-heading" aria-busy={switching}>
	{#if !main}
		<h2 id="dash-heading" class="dash-title">Your week</h2>
		<p class="muted">
			Load your characters from Battle.net to see your main's score, Great Vault and next keys here.
		</p>
		<button class="action" type="button" onclick={loadRoster} disabled={loadingRoster}>
			{loadingRoster ? 'Loading characters…' : 'Load from Battle.net'}
		</button>
		{#if rosterFailed}
			<p class="error" role="alert">Battle.net didn't answer. Try again in a moment.</p>
		{/if}
	{:else}
		<div class="dash-head">
			<div class="dash-who">
				<h2 id="dash-heading" class="dash-title">Your week</h2>
				<p class="who">
					<span
						class="class-dot"
						style={`background: ${classColorVar(main.className, 'currentColor')};`}
						aria-hidden="true"
					></span>
					<a href={main.href}>{main.name}</a>
					<span class="muted">{main.realmName} ({main.region.toUpperCase()})</span>
				</p>
			</div>
			{#if dashboard.characters.length > 1}
				<label class="switch">
					<span>Main character</span>
					<select
						value={main.key}
						disabled={switching}
						onchange={(event) => void chooseMain(event.currentTarget.value, event.currentTarget)}
					>
						{#each dashboard.characters as c (c.key)}
							<option value={c.key}>
								{c.name} · {c.realmName}{c.score !== null ? ` · ${whole(c.score)}` : ''}
							</option>
						{/each}
					</select>
				</label>
			{/if}
		</div>
		{#if switchFailed}
			<p class="error" role="alert">Your main couldn't be changed. Try again.</p>
		{/if}

		{#if summary && main.stale}
			<p class="muted">
				These numbers may be out of date.
				<a class="link" href={main.href}>Open the character page</a>
				to refresh them.
			</p>
		{/if}

		{#if !summary}
			<p class="muted">
				{main.name} can't be loaded right now.
				<a class="link" href={main.href}>Open the character page</a>
				to try again.
			</p>
		{:else}
			<div class="tiles">
				<div class="tile">
					<h3 class="tile-label">Mythic+ score</h3>
					<p class="tile-value">
						<ScoreColor score={summary.score}>{one(summary.score)}</ScoreColor>
					</p>
					<p class="tile-note">
						{summary.weekGain !== null
							? `${signed(summary.weekGain)} this week`
							: 'No change since the reset'}
					</p>
					<a class="tile-link" href={main.href}>Character page</a>
				</div>

				<div class="tile">
					<h3 class="tile-label">Great Vault</h3>
					<p class="tile-value">
						{summary.week.keys}{summary.week.more ? '+' : ''}
						<span class="tile-unit">{summary.week.keys === 1 ? 'key' : 'keys'} this week</span>
					</p>
					<div
						class="pips"
						role="img"
						aria-label={`${summary.week.vaultSlots} of 3 dungeon slots unlocked`}
					>
						{#each VAULT_THRESHOLDS as need, i (need)}
							<span class="pip" class:on={i < summary.week.vaultSlots}></span>
						{/each}
					</div>
					<p class="tile-note">{vaultNote(summary.week)}</p>
					<p class="tile-note">
						{#if now === null}
							Resets {shortDate(summary.week.nextReset)}
						{:else if weekOver && gaveUpOn === summary.week.nextReset}
							The week has reset. Reload the page for the new week.
						{:else if weekOver}
							The week has reset. Loading the new week…
						{:else}
							Resets in {countdownText(Date.parse(summary.week.nextReset) - now)}
						{/if}
					</p>
				</div>

				<div class="tile tile-wide">
					<h3 class="tile-label">
						Next keys
						<span class="tile-aside">
							{summary.target.goal ? 'toward your goal of' : `toward ${summary.target.label},`}
							<ScoreColor score={summary.target.score}>{whole(summary.target.score)}</ScoreColor>
						</span>
					</h3>
					{#if !summary.hasMythicPlus}
						<p class="tile-note">No Mythic+ runs this season yet. Any timed +2 adds score.</p>
					{:else if summary.nextKeys.length > 0}
						<ol class="keys">
							{#each summary.nextKeys as step (step.dungeon)}
								<li>
									<span class="level">+{step.toLevel}</span>
									<span class="dungeon">{step.dungeon}</span>
									<span class="gain">+{Math.round(step.gain)}</span>
								</li>
							{/each}
						</ol>
						{#if summary.reachable}
							<p class="tile-note">
								{summary.planKeys}
								{summary.planKeys === 1 ? 'key gets' : 'keys get'} you there.
							</p>
						{/if}
					{:else}
						<p class="tile-note">Every dungeon is at the highest level the planner covers.</p>
					{/if}
					{#if summary.goal}
						<div class="goal">
							<span class="goal-text">
								Goal
								<ScoreColor score={summary.goal.target}>
									{whole(summary.goal.target)}
								</ScoreColor>{summary.goal.achieved
									? ' reached'
									: `: ${percent(summary.goal.progress)}% of the way`}
							</span>
							<span class="bar" aria-hidden="true">
								<span
									style={`width: ${summary.goal.achieved ? 100 : percent(summary.goal.progress)}%`}
								></span>
							</span>
						</div>
					{/if}
				</div>

				<div class="tile">
					<h3 class="tile-label">Season title</h3>
					{#if summary.title}
						{#if summary.title.inRange}
							<p class="tile-value">In range</p>
							<p class="tile-note">
								Above the cutoff of
								<ScoreColor score={summary.title.cutoff}>{one(summary.title.cutoff)}</ScoreColor>.
								{#if summary.title.projectedGap !== null && summary.title.projectedGap > 0 && summary.title.projected !== null}
									The cutoff is heading for about
									<ScoreColor score={summary.title.projected}>
										{whole(summary.title.projected)}
									</ScoreColor>
									by {shortDate(summary.title.projectedAt)}. Keep pushing to stay in range.
								{:else}
									Stay there until the season ends.
								{/if}
							</p>
						{:else}
							<p class="tile-value">
								{one(Math.max(0.1, summary.title.gap))} <span class="tile-unit">to go</span>
							</p>
							<p class="tile-note">
								Cutoff
								<ScoreColor score={summary.title.cutoff}>
									{one(summary.title.cutoff)}
								</ScoreColor>{#if summary.title.projectedGap !== null && summary.title.projected !== null},
									about
									<ScoreColor score={summary.title.projected}>
										{whole(summary.title.projected)}
									</ScoreColor>
									by {shortDate(summary.title.projectedAt)}{/if}
							</p>
						{/if}
					{:else}
						<p class="tile-note">The title cutoff can't be loaded right now.</p>
					{/if}
					<a class="tile-link" href={`/week?region=${main.region}`}>This week in Mythic+</a>
				</div>

				{#if dashboard.team}
					<div class="tile">
						<TeamBestKey team={dashboard.team} />
					</div>
				{/if}
			</div>
		{/if}
	{/if}
</section>

<style>
	.dash {
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 20px 0 28px;
		transition: opacity 150ms ease;
	}

	.dash.busy {
		opacity: 0.6;
	}

	.dash-head {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		justify-content: space-between;
		gap: 12px;
	}

	.dash-title {
		font-family: var(--font-heading);
		font-size: 1.25rem;
		font-weight: 700;
		margin: 0;
	}

	.who {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 8px;
		margin: 4px 0 0;
		font-family: var(--font-body);
		font-size: 0.9375rem;
	}

	.who a {
		font-weight: 600;
		color: hsl(var(--foreground));
	}

	.class-dot {
		width: 8px;
		height: 8px;
		border-radius: 999px;
	}

	.switch {
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-family: var(--font-body);
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}

	.switch select {
		max-width: min(100%, 22rem);
		padding: 6px 10px;
		border: 1px solid hsl(var(--border));
		border-radius: 6px;
		background: hsl(var(--background));
		color: hsl(var(--foreground));
		font: inherit;
		font-size: 0.875rem;
	}

	.muted {
		margin: 0;
		font-family: var(--font-body);
		font-size: 0.9375rem;
		color: hsl(var(--muted-foreground));
	}

	.error {
		margin: 0;
		font-family: var(--font-body);
		font-size: 0.875rem;
		color: hsl(var(--destructive));
	}

	.link {
		color: hsl(var(--link));
		font-weight: 600;
	}

	.action {
		width: fit-content;
		padding: 8px 14px;
		border: 0;
		border-radius: 6px;
		background: hsl(var(--primary));
		color: hsl(var(--primary-foreground));
		font-family: var(--font-body);
		font-size: 0.875rem;
		font-weight: 600;
		cursor: pointer;
	}

	.action:disabled {
		cursor: progress;
		opacity: 0.7;
	}

	.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr));
		gap: 8px;
	}

	.tile {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
		padding: 12px 14px;
		border: 1px solid hsl(var(--border));
		border-radius: 8px;
		background: hsl(var(--card));
		font-family: var(--font-body);
	}

	.tile-wide {
		grid-column: span 2;
	}

	/* One column left: spanning two would add a column. */
	@media (max-width: 340px) {
		.tile-wide {
			grid-column: auto;
		}
	}

	.tile :global(.tile-label) {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 2px 8px;
		margin: 0;
		font-family: var(--font-body);
		font-size: 0.8125rem;
		font-weight: 500;
		color: hsl(var(--muted-foreground));
	}

	.tile-aside {
		font-weight: 400;
	}

	.tile-value {
		margin: 0;
		font-size: 1.5rem;
		font-weight: 600;
		color: hsl(var(--foreground));
	}

	.tile-unit {
		font-size: 0.875rem;
		font-weight: 500;
		color: hsl(var(--muted-foreground));
	}

	.tile :global(.tile-note) {
		margin: 0;
		font-size: 0.8125rem;
		line-height: 1.45;
		color: hsl(var(--muted-foreground));
	}

	.tile :global(.tile-key) {
		margin: 0;
		font-size: 1rem;
		font-weight: 600;
		color: hsl(var(--foreground));
	}

	.tile :global(.level) {
		font-family: var(--font-heading);
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}

	.tile :global(.tile-link) {
		margin-top: auto;
		padding-top: 4px;
		width: fit-content;
		font-size: 0.8125rem;
		font-weight: 600;
		color: hsl(var(--link));
	}

	.pips {
		display: flex;
		gap: 4px;
		margin: 2px 0;
	}

	.pip {
		width: 28px;
		height: 8px;
		border-radius: 999px;
		background: hsl(var(--border));
	}

	.pip.on {
		background: hsl(var(--link));
	}

	.keys {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-size: 0.9375rem;
	}

	.keys li {
		display: grid;
		grid-template-columns: 2.5rem minmax(0, 1fr) auto;
		gap: 8px;
		align-items: baseline;
	}

	.keys .dungeon {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.keys .gain {
		font-variant-numeric: tabular-nums;
		color: hsl(var(--muted-foreground));
	}

	.goal {
		display: flex;
		flex-direction: column;
		gap: 4px;
		margin-top: 6px;
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}

	.bar {
		display: block;
		height: 8px;
		border-radius: 999px;
		background: hsl(var(--border));
		overflow: hidden;
	}

	.bar span {
		display: block;
		height: 100%;
		border-radius: 999px;
		background: hsl(var(--link));
	}
</style>
