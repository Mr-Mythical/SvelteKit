<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { signIn } from '@auth/sveltekit/client';
	import { toast } from 'svelte-sonner';
	import Target from '@lucide/svelte/icons/target';
	import X from '@lucide/svelte/icons/x';
	import type { ScoreGoal } from '$lib/db/scoreGoals';
	import { planKeysForGoal, type GoalPlan } from '$lib/calculations/goalPlan';
	import { fetchRuns, type FetchRunsResult } from '$lib/data/characterData';
	import { MAX_TARGET_SCORE, parseScoreInput } from '$lib/calculations/calculatorState';
	import { myWowCharacters } from '$lib/data/myWowCharacters';
	import { activeCharacter, wowSummaryStore } from '$lib/stores/calculator';
	import { classColorVar } from '$lib/ui/classColors';
	// en-GB in UTC, so the server render and the browser show the same day.
	import { shortDate } from '$lib/ui/dates';
	import { logClientError } from '$lib/clientLog';
	import { track } from '$lib/analytics/client';
	import { DISCORD_URL } from '$lib/data/addons';
	import ScoreColor from '../scoreColor.svelte';
	import { MAX_CHARACTER_LEVEL } from '$lib/data/season';

	import type { GoalCharacter } from './goalPrompt.svelte';

	interface Props {
		/**
		 * Stored goals from the server load; scores are refreshed after mount.
		 * Bound by the page, whose calculator shows the goal of its character.
		 */
		goals: ScoreGoal[];
	}

	let { goals = $bindable() }: Props = $props();

	const MIN_LEVEL = MAX_CHARACTER_LEVEL;
	const MILESTONES = [1500, 2000, 2500, 3000, 3400];

	type PlanState =
		| { status: 'loading' }
		| { status: 'ready'; plan: GoalPlan }
		| { status: 'error' };

	let plans = $state<Record<number, PlanState>>({});
	let selectedKey = $state('');
	let targetInput = $state('');
	let saving = $state(false);
	let signingIn = $state(false);

	const signedIn = $derived(!!page.data.session?.user);

	interface CharacterOption {
		key: string;
		characterName: string;
		realm: string;
		region: string;
		className: string | null;
		label: string;
	}

	function optionKey(region: string, realm: string, name: string): string {
		return `${region}|${realm}|${name}`.toLowerCase();
	}

	function capitalize(name: string): string {
		return name.charAt(0).toUpperCase() + name.slice(1);
	}

	function realmLabel(slug: string): string {
		return slug.split('-').map(capitalize).join(' ');
	}

	const options = $derived.by(() => {
		const list: CharacterOption[] = [];
		const add = (o: Omit<CharacterOption, 'key' | 'label'> & { realmName?: string }) => {
			const key = optionKey(o.region, o.realm, o.characterName);
			if (list.some((option) => option.key === key)) return;
			list.push({
				key,
				characterName: o.characterName,
				realm: o.realm,
				region: o.region,
				className: o.className,
				label: `${capitalize(o.characterName)} · ${o.realmName || realmLabel(o.realm)} (${o.region.toUpperCase()})`
			});
		};

		if ($activeCharacter) {
			add({ ...$activeCharacter, className: $wowSummaryStore?.character_class?.name ?? null });
		}
		for (const c of $myWowCharacters.characters) {
			if (c.level >= MIN_LEVEL) add(c);
		}
		return list;
	});

	// Follow the character loaded in the calculator; otherwise keep a valid selection.
	$effect(() => {
		if ($activeCharacter) {
			selectedKey = optionKey(
				$activeCharacter.region,
				$activeCharacter.realm,
				$activeCharacter.characterName
			);
		}
	});
	$effect(() => {
		if (options.length > 0 && !options.some((o) => o.key === selectedKey)) {
			selectedKey = options[0].key;
		}
	});

	const selected = $derived(options.find((o) => o.key === selectedKey) ?? null);
	const typedTarget = $derived(parseScoreInput(targetInput));
	const targetTooHigh = $derived(typedTarget !== null && typedTarget > MAX_TARGET_SCORE);
	const target = $derived(typedTarget !== null && !targetTooHigh ? typedTarget : null);
	const selectedHasGoal = $derived(
		!!selected && goals.some((g) => optionKey(g.region, g.realm, g.characterName) === selected.key)
	);

	// Plans can be asked for twice for one goal: once on mount and again when
	// the refresh finds a new score. The runs are the same both times, so they
	// are fetched once per character, and only the latest request for a goal
	// may write its plan. Neither needs to be reactive.
	const runsRequests: Record<string, Promise<FetchRunsResult>> = {};
	const planSeq: Record<number, number> = {};

	function runsFor(goal: ScoreGoal): Promise<FetchRunsResult> {
		const key = optionKey(goal.region, goal.realm, goal.characterName);
		let request = runsRequests[key];
		if (!request) {
			request = fetchRuns(goal.region, goal.realm, goal.characterName).then((result) => {
				// A failed fetch is tried again next time instead of being kept.
				if (result.kind === 'error') delete runsRequests[key];
				return result;
			});
			runsRequests[key] = request;
		}
		return request;
	}

	async function loadPlan(goal: ScoreGoal) {
		const seq = (planSeq[goal.id] = (planSeq[goal.id] ?? 0) + 1);
		if (goal.currentScore >= goal.targetScore) return;
		plans[goal.id] = { status: 'loading' };
		const result = await runsFor(goal);
		if (seq !== planSeq[goal.id]) return;
		if (result.kind === 'error') {
			plans[goal.id] = { status: 'error' };
			return;
		}
		const runs = result.kind === 'ok' ? result.runs : [];
		// Plan for the gap on the official score, so a small difference between it
		// and the sum of the listed runs never hides the keys still needed.
		const runTotal = runs.reduce((sum, run) => sum + run.score, 0);
		const needed = runTotal + (goal.targetScore - goal.currentScore);
		plans[goal.id] = { status: 'ready', plan: planKeysForGoal(runs, needed) };
	}

	function applyGoals(next: ScoreGoal[]) {
		const previous = new Map(goals.map((g) => [g.id, g]));
		goals = next;
		for (const goal of next) {
			const before = previous.get(goal.id);
			const changed =
				!before ||
				before.targetScore !== goal.targetScore ||
				before.currentScore !== goal.currentScore;
			if (changed || !plans[goal.id]) void loadPlan(goal);
		}
	}

	async function refresh() {
		try {
			const response = await fetch('/api/score-goals');
			if (!response.ok) return;
			const data = (await response.json()) as { goals: ScoreGoal[] };
			applyGoals(data.goals);
		} catch (error) {
			logClientError('goalTracker', 'Failed to refresh score goals', error);
		}
	}

	onMount(() => {
		if (!signedIn) return;
		void myWowCharacters.init();
		// Plans for the stored goals start now; the refresh re-plans any whose score moved.
		for (const goal of goals) void loadPlan(goal);
		void refresh();
	});

	async function saveGoal(e: SubmitEvent) {
		e.preventDefault();
		if (!selected || target === null || saving) return;
		saving = true;
		try {
			if (await trackGoal(selected, target, 'tracker')) targetInput = '';
		} finally {
			saving = false;
		}
	}

	/** Saves a goal and shows it in the list; true when it was saved. */
	export async function trackGoal(
		character: GoalCharacter,
		savedTarget: number,
		from: 'tracker' | 'after_import'
	): Promise<boolean> {
		try {
			const response = await fetch('/api/score-goals', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					characterName: character.characterName,
					realm: character.realm,
					region: character.region,
					className: character.className,
					targetScore: savedTarget
				})
			});
			const data = (await response.json()) as { goals?: ScoreGoal[]; error?: string };
			if (!response.ok || !data.goals) {
				toast.error(data.error ?? 'Failed to save goal.');
				return false;
			}
			applyGoals(data.goals);
			track('goal_saved', from);
			toast.success(`Tracking ${capitalize(character.characterName)} to ${savedTarget}.`);
			return true;
		} catch (error) {
			logClientError('goalTracker', 'Failed to save score goal', error);
			toast.error('Failed to save goal.');
			return false;
		}
	}

	async function removeGoal(goal: ScoreGoal) {
		const before = goals;
		goals = goals.filter((g) => g.id !== goal.id);
		try {
			const response = await fetch(`/api/score-goals?id=${goal.id}`, { method: 'DELETE' });
			if (!response.ok) throw new Error(String(response.status));
			track('goal_removed');
		} catch (error) {
			goals = before;
			logClientError('goalTracker', 'Failed to remove score goal', error);
			toast.error('Failed to remove goal.');
		}
	}

	async function signInForGoals() {
		track('sign_in_click', 'goal_tracker');
		signingIn = true;
		try {
			await signIn('battlenet');
		} catch (error) {
			logClientError('goalTracker', 'Sign in failed before redirect', error);
			signingIn = false;
		}
	}

	function progressPercent(goal: ScoreGoal): number {
		if (goal.currentScore >= goal.targetScore) return 100;
		const span = goal.targetScore - goal.startScore;
		if (span <= 0) return 0;
		return Math.max(0, Math.min(100, ((goal.currentScore - goal.startScore) / span) * 100));
	}

	function calculatorHref(goal: ScoreGoal): string {
		const params = new URLSearchParams({
			char: goal.characterName,
			region: goal.region,
			realm: goal.realm
		});
		return `/rating-calculator?${params}`;
	}
</script>

<section class="goals" aria-labelledby="goals-heading">
	<div class="goals-head">
		<h2 id="goals-heading" class="col-label">Score goals</h2>
		{#if signedIn && goals.length > 0}
			<span class="goals-note">Scores update when you open this page.</span>
		{/if}
	</div>

	{#if !signedIn}
		<div class="pitch">
			<p class="pitch-copy">
				Save a target score for each character. Every time you come back you see how far you have
				moved and exactly which keys to time next.
			</p>
			<button type="button" class="btn btn-primary" onclick={signInForGoals} disabled={signingIn}>
				<Target class="h-4 w-4" />
				{signingIn ? 'Redirecting to Battle.net…' : 'Sign in to track a goal'}
			</button>
		</div>
	{:else}
		{#if goals.length > 0}
			<ul class="goal-list">
				{#each goals as goal (goal.id)}
					{@const reached = goal.currentScore >= goal.targetScore}
					{@const plan = plans[goal.id]}
					<li class="goal" class:reached>
						<div class="goal-top">
							<div class="goal-who">
								<a
									class="goal-name"
									href={calculatorHref(goal)}
									style={`color: ${classColorVar(goal.className, 'inherit')};`}
									title="Open in calculator"
								>
									{capitalize(goal.characterName)}
								</a>
								<span class="goal-realm">
									{realmLabel(goal.realm)} · {goal.region.toUpperCase()}
								</span>
							</div>
							<div class="goal-score tabular">
								<span class="goal-current"
									><ScoreColor score={goal.currentScore}>{goal.currentScore.toFixed(0)}</ScoreColor
									></span
								>
								<span class="goal-arrow" aria-hidden="true">→</span>
								<span class="sr-only">of target</span>
								<span class="goal-target"
									><ScoreColor score={goal.targetScore}>{goal.targetScore}</ScoreColor></span
								>
							</div>
							<button
								type="button"
								class="goal-remove"
								onclick={() => removeGoal(goal)}
								aria-label={`Remove goal for ${capitalize(goal.characterName)}`}
							>
								<X class="h-4 w-4" />
							</button>
						</div>

						<div
							class="goal-bar"
							role="progressbar"
							aria-valuemin={0}
							aria-valuemax={100}
							aria-valuenow={Math.round(progressPercent(goal))}
							aria-label={`Progress to ${goal.targetScore}`}
						>
							<span class="goal-bar-fill" style={`width: ${progressPercent(goal)}%;`}></span>
						</div>

						<div class="goal-status tabular">
							{#if reached}
								<span class="goal-reached">Goal reached</span>
							{:else}
								<span>{Math.ceil(goal.targetScore - goal.currentScore)} to go</span>
							{/if}
							{#if goal.week}
								<span class="goal-week" class:up={goal.week.gain > 0}>
									{#if goal.week.gain > 0}
										+{goal.week.gain.toFixed(0)} since {shortDate(goal.week.since)}
									{:else}
										No change since {shortDate(goal.week.since)}
									{/if}
								</span>
							{/if}
						</div>

						{#if goal.history.length > 1}
							<details class="goal-history">
								<summary>Weekly history</summary>
								<table class="history-table tabular">
									<thead>
										<tr
											><th scope="col">Week of</th><th scope="col">Score</th><th scope="col"
												>Gain</th
											></tr
										>
									</thead>
									<tbody>
										{#each goal.history as week (week.weekStart)}
											<tr>
												<td>{shortDate(week.weekStart)}</td>
												<td
													><ScoreColor score={week.startScore}
														>{week.startScore.toFixed(0)}</ScoreColor
													>
													→
													<ScoreColor score={week.endScore}>{week.endScore.toFixed(0)}</ScoreColor
													></td
												>
												<td class:up={week.gain > 0}>
													{week.gain > 0 ? `+${week.gain.toFixed(0)}` : '0'}
												</td>
											</tr>
										{/each}
									</tbody>
								</table>
							</details>
						{/if}

						{#if !reached}
							<div class="goal-plan">
								<span class="plan-label">Keys to time</span>
								{#if !plan || plan.status === 'loading'}
									<span class="plan-muted">Loading runs…</span>
								{:else if plan.status === 'error'}
									<span class="plan-muted">Runs unavailable right now.</span>
								{:else if plan.plan.steps.length === 0}
									<span class="plan-muted">No higher keys to suggest.</span>
								{:else}
									<ul class="plan-steps">
										{#each plan.plan.steps as step (step.dungeon)}
											<li class="plan-step" title={step.dungeon}>
												<span class="plan-level tabular">+{step.toLevel}</span>
												<span class="plan-dungeon">{step.shortName}</span>
												<span class="plan-gain tabular">+{step.gain.toFixed(0)}</span>
											</li>
										{/each}
									</ul>
									{#if !plan.plan.reachable}
										<span class="plan-muted">Target is beyond the planner's key range.</span>
									{/if}
								{/if}
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}

		{#if goals.length > 0}
			<p class="goals-note">
				Get this plan by Discord message at every weekly reset: run <code>/link</code> in the
				<a class="discord-link" href={DISCORD_URL} target="_blank" rel="noopener noreferrer"
					>Mr. Mythical Discord</a
				>.
			</p>
		{/if}

		<form class="goal-form" onsubmit={saveGoal}>
			{#if options.length === 0}
				<p class="plan-muted">
					{$myWowCharacters.loaded
						? 'Import a character in the calculator to set a goal for it.'
						: 'Loading your characters…'}
				</p>
			{:else}
				<label class="form-field form-field--grow">
					<span class="field-label">Character</span>
					<select class="form-control" bind:value={selectedKey}>
						{#each options as option (option.key)}
							<option value={option.key}>{option.label}</option>
						{/each}
					</select>
				</label>
				<label class="form-field">
					<span class="field-label">Target score</span>
					<input
						class="form-control tabular"
						type="text"
						inputmode="numeric"
						placeholder="e.g. 3000"
						list="goal-milestones"
						aria-describedby={targetTooHigh ? 'goal-target-hint' : undefined}
						bind:value={targetInput}
					/>
					{#if targetTooHigh}
						<span id="goal-target-hint" class="target-hint" role="status">
							Targets go up to {MAX_TARGET_SCORE}.
						</span>
					{/if}
					<datalist id="goal-milestones">
						{#each MILESTONES as milestone (milestone)}
							<option value={milestone}></option>
						{/each}
					</datalist>
				</label>
				<button type="submit" class="btn btn-primary" disabled={target === null || saving}>
					<Target class="h-4 w-4" />
					{saving ? 'Saving…' : selectedHasGoal ? 'Update goal' : 'Track goal'}
				</button>
			{/if}
		</form>
	{/if}
</section>

<style>
	.goals {
		display: flex;
		flex-direction: column;
		gap: 12px;
		margin-block: clamp(20px, 3vw, 32px);
		padding: clamp(16px, 2.4vw, 24px);
		border: 1px solid hsl(var(--border));
		border-radius: 12px;
		background: hsl(var(--card));
	}

	.goals-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 16px;
		flex-wrap: wrap;
	}

	.col-label,
	.field-label,
	.plan-label {
		font-family: var(--font-body);
		font-size: 0.75rem;
		font-weight: 500;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: hsl(var(--muted-foreground));
		margin: 0;
	}

	.field-label,
	.plan-label {
		font-size: 0.6875rem;
		letter-spacing: 0.12em;
	}

	.goals-note,
	.plan-muted,
	.pitch-copy {
		font-family: var(--font-body);
		font-size: 0.8125rem;
		line-height: 1.45;
		color: hsl(var(--muted-foreground));
		margin: 0;
	}

	.discord-link {
		color: hsl(var(--link));
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.goals-note code {
		padding: 1px 5px;
		border-radius: 4px;
		background: hsl(var(--muted));
		color: hsl(var(--foreground));
	}

	.pitch {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		flex-wrap: wrap;
	}

	.pitch-copy {
		font-size: 0.9375rem;
		max-width: 60ch;
	}

	.tabular {
		font-variant-numeric: tabular-nums;
	}

	.goal-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
	}

	.goal {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 14px 0;
		border-top: 1px solid hsl(var(--border));
	}

	.goal-top {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto auto;
		align-items: baseline;
		gap: 12px;
	}

	.goal-who {
		display: flex;
		align-items: baseline;
		gap: 10px;
		flex-wrap: wrap;
		min-width: 0;
	}

	.goal-name {
		font-family: var(--font-heading);
		font-size: 1.125rem;
		font-weight: 700;
		text-decoration: none;
	}

	.goal-name:hover,
	.goal-name:focus-visible {
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.goal-realm {
		font-family: var(--font-body);
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}

	.goal-score {
		display: inline-flex;
		align-items: baseline;
		gap: 8px;
		font-family: var(--font-heading);
		font-weight: 700;
	}

	.goal-current {
		font-size: 1.375rem;
		color: hsl(var(--foreground));
	}

	.goal-arrow,
	.goal-target {
		font-size: 1rem;
		color: hsl(var(--muted-foreground));
	}

	.goal-remove {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 32px;
		height: 32px;
		align-self: center;
		border: none;
		border-radius: 6px;
		background: transparent;
		color: hsl(var(--muted-foreground));
		cursor: pointer;
	}

	.goal-remove:hover {
		color: hsl(var(--foreground));
		background: hsl(var(--muted) / 0.6);
	}

	.goal-remove:focus-visible,
	.btn:focus-visible,
	.form-control:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	.goal-bar {
		height: 6px;
		border-radius: 3px;
		background: hsl(var(--muted));
		overflow: hidden;
	}

	.goal-bar-fill {
		display: block;
		height: 100%;
		border-radius: 3px;
		background: hsl(var(--primary));
		transition: width 200ms cubic-bezier(0.25, 1, 0.5, 1);
	}

	.goal-status {
		display: flex;
		gap: 16px;
		flex-wrap: wrap;
		font-family: var(--font-body);
		font-size: 0.875rem;
		color: hsl(var(--foreground));
	}

	.goal-week {
		color: hsl(var(--muted-foreground));
	}

	.goal-week.up,
	.goal-reached {
		color: hsl(var(--link));
		font-weight: 500;
	}

	.goal-history summary {
		width: fit-content;
		cursor: pointer;
		font-family: var(--font-body);
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}

	.goal-history summary:hover {
		color: hsl(var(--foreground));
	}

	.history-table {
		margin-top: 8px;
		border-collapse: collapse;
		font-family: var(--font-body);
		font-size: 0.8125rem;
	}

	.history-table th {
		text-align: left;
		font-weight: 500;
		color: hsl(var(--muted-foreground));
	}

	.history-table th,
	.history-table td {
		padding: 3px 20px 3px 0;
	}

	.history-table td.up {
		color: hsl(var(--link));
		font-weight: 500;
	}

	.goal-plan {
		display: flex;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
	}

	.plan-steps {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.plan-step {
		display: inline-flex;
		align-items: baseline;
		gap: 6px;
		padding: 4px 10px;
		border: 1px solid hsl(var(--border));
		border-radius: 6px;
		font-family: var(--font-body);
		font-size: 0.8125rem;
	}

	.plan-level {
		font-family: var(--font-heading);
		font-weight: 700;
		color: hsl(var(--foreground));
	}

	.plan-dungeon {
		color: hsl(var(--foreground));
	}

	.plan-gain {
		color: hsl(var(--muted-foreground));
	}

	.target-hint {
		font-family: var(--font-body);
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}

	.goal-form {
		display: flex;
		align-items: flex-end;
		gap: 12px;
		flex-wrap: wrap;
		padding-top: 14px;
		border-top: 1px solid hsl(var(--border));
	}

	.form-field {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 140px;
	}

	.form-field--grow {
		flex: 1 1 220px;
	}

	.form-control {
		min-height: 44px;
		padding: 8px 12px;
		border: 1px solid hsl(var(--border));
		border-radius: 6px;
		background: hsl(var(--background));
		color: hsl(var(--foreground));
		font-family: var(--font-body);
		font-size: 0.9375rem;
	}

	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		min-height: 44px;
		padding: 10px 14px;
		border: 1px solid transparent;
		border-radius: 6px;
		font-family: var(--font-body);
		font-size: 0.875rem;
		font-weight: 500;
		cursor: pointer;
		transition: background-color 150ms cubic-bezier(0.25, 1, 0.5, 1);
	}

	.btn-primary {
		background: hsl(var(--primary));
		color: hsl(var(--primary-foreground));
	}

	.btn-primary:hover:not(:disabled) {
		background: hsl(var(--primary) / 0.9);
	}

	.btn:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	@media (max-width: 520px) {
		.goal-form .btn,
		.pitch .btn {
			width: 100%;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.goal-bar-fill,
		.btn {
			transition: none;
		}
	}
</style>
