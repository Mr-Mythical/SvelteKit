<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { page } from '$app/state';
	import { replaceState } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import ArrowUp from '@lucide/svelte/icons/chevron-up';
	import ArrowDown from '@lucide/svelte/icons/chevron-down';
	import X from '@lucide/svelte/icons/x';
	import LinkIcon from '@lucide/svelte/icons/link';
	import RealmCombobox from '../combobox/realmCombobox.svelte';
	import ScoreColor from '../scoreColor.svelte';
	import { realmsForRegion, type Region } from '$lib/types/realms';
	import { myWowCharacters } from '$lib/data/myWowCharacters';
	import { classColorVar } from '$lib/ui/classColors';
	import { logClientError } from '$lib/clientLog';
	import { track } from '$lib/analytics/client';
	import {
		MAX_TEAM_SIZE,
		memberKey,
		parseMemberKey,
		suggestTeamLevel,
		teamGainsAtLevel,
		type TeamMember
	} from '$lib/calculations/teamPlan';
	import { KEYSTONE_SCORING } from '$lib/calculations/keystoneCalculations';
	import { characterPath } from '$lib/calculations/characterProfile';
	import type { TeamPlanResponse } from '../../routes/api/team-plan/+server';
	import { MAX_CHARACTER_LEVEL } from '$lib/data/season';

	interface Props {
		/** True on the dedicated /team page, false when embedded in the calculator. */
		standalone?: boolean;
		/** A saved team: start from its members and level, and leave the URL alone. */
		saved?: { members: string[]; level: number | null } | null;
		/** What "Copy share link" copies, e.g. a saved team's short link. Default: a /team link. */
		shareUrl?: string | null;
		/** Called with the members and level whenever they change. */
		onchange?: (state: { keys: string[]; level: number | null }) => void;
		/** Extra controls next to the share button, e.g. saving the team. */
		actions?: Snippet;
	}

	let { standalone = false, saved = null, shareUrl = null, onchange, actions }: Props = $props();

	// The /team page owns its URL and uses short names. Embedded, the planner
	// shares the URL with the calculator, so its names are prefixed.
	// svelte-ignore state_referenced_locally
	const MEMBER_PARAM = standalone ? 'm' : 'team';
	// svelte-ignore state_referenced_locally
	const LEVEL_PARAM = standalone ? 'level' : 'teamLevel';

	const MIN_LEVEL = KEYSTONE_SCORING.MIN_TIMED_LEVEL;
	const MAX_LEVEL = KEYSTONE_SCORING.MAX_LEVEL_SEARCH;
	const MIN_ROSTER_LEVEL = MAX_CHARACTER_LEVEL;

	let keys = $state<string[]>([]);
	let members = $state<TeamMember[]>([]);
	let missing = $state<string[]>([]);
	/** Keys whose lookup failed (the request, not the character), with a retry. */
	let failed = $state<string[]>([]);
	let level = $state<number | null>(null);
	/**
	 * True once a level was picked: with the stepper, in a link or in a saved
	 * team. Until then the level follows the group's suggested level.
	 */
	let levelChosen = $state(false);
	/** Set once the starting team is read, so `onchange` doesn't see the empty first state. */
	let ready = $state(false);

	let region = $state<Region>('us');
	let realm = $state('');
	let name = $state('');

	const signedIn = $derived(!!page.data.session?.user);
	const full = $derived(keys.length >= MAX_TEAM_SIZE);
	const ranked = $derived(
		members.length > 0 && level !== null ? teamGainsAtLevel(members, level) : []
	);
	const top = $derived(ranked.find((row) => row.total > 0) ?? null);
	const suggestedLevel = $derived(members.length > 0 ? suggestTeamLevel(members) : null);
	const rosterOptions = $derived(
		$myWowCharacters.characters
			.filter((c) => c.level >= MIN_ROSTER_LEVEL)
			.map((c) => ({
				key: memberKey({ region: c.region, realm: c.realm, name: c.characterName }),
				label: c.characterName,
				realmName: c.realmName || realmLabel(c.realm),
				region: c.region,
				className: c.className
			}))
			.filter((c) => !keys.includes(c.key))
			.slice(0, 8)
	);

	function capitalize(value: string): string {
		return value.charAt(0).toUpperCase() + value.slice(1);
	}

	function realmLabel(slug: string): string {
		return slug.split('-').map(capitalize).join(' ');
	}

	function describeKey(key: string): string {
		const parsed = parseMemberKey(key);
		return parsed
			? `${capitalize(parsed.name)} (${realmLabel(parsed.realm)}, ${parsed.region.toUpperCase()})`
			: key;
	}

	/** Names shared by two or more characters, which then need their realm to tell apart. */
	function sharedNames(names: string[]): string[] {
		const lower = names.map((n) => n.toLowerCase());
		return lower.filter((name) => lower.indexOf(name) !== lower.lastIndexOf(name));
	}
	const sharedRosterNames = $derived(sharedNames(rosterOptions.map((o) => o.label)));
	const sharedMemberNames = $derived(sharedNames(members.map((m) => m.name)));

	$effect(() => {
		if (!ready) return;
		// A level nobody picked is not part of the team: it is worked out again each time.
		onchange?.({ keys: [...keys], level: levelChosen ? level : null });
	});

	/** Rewrites only the planner's own params; anything else in the URL is left alone. */
	function syncUrl() {
		// A saved team's short link is its URL.
		if (saved) return;
		try {
			const url = new URL(window.location.href);
			url.searchParams.delete(MEMBER_PARAM);
			url.searchParams.delete(LEVEL_PARAM);
			for (const key of keys) url.searchParams.append(MEMBER_PARAM, key);
			if (levelChosen && level !== null && keys.length > 0) {
				url.searchParams.set(LEVEL_PARAM, String(level));
			}
			replaceState(url.pathname + url.search + url.hash, {});
		} catch (error) {
			logClientError('teamPlanner', 'Failed to update URL', error);
		}
	}

	/**
	 * Looks up the given keys and merges the answer into the team. Each added
	 * character is looked up on its own, so building a team of five costs five
	 * lookups, not 1+2+3+4+5. Answers can come back in any order: they are
	 * merged by key, and a key removed in the meantime is ignored.
	 */
	async function load(requested: string[]) {
		if (requested.length === 0) return;
		failed = failed.filter((k) => !requested.includes(k));
		let data: TeamPlanResponse;
		try {
			const params = new URLSearchParams(requested.map((key) => ['m', key]));
			const response = await fetch(`/api/team-plan?${params}`);
			if (!response.ok) throw new Error(`team plan answered ${response.status}`);
			data = (await response.json()) as TeamPlanResponse;
		} catch (error) {
			logClientError('teamPlanner', 'Failed to load team plan', error);
			const stillWanted = requested.filter(
				(k) => keys.includes(k) && !members.some((m) => memberKey(m) === k)
			);
			failed = [...failed.filter((k) => !stillWanted.includes(k)), ...stillWanted];
			toast.error('Could not load the team. Try again shortly.');
			return;
		}
		const byKey: Record<string, TeamMember> = Object.fromEntries(
			members.map((m) => [memberKey(m), m])
		);
		for (const member of data.members) {
			const key = memberKey(member);
			if (keys.includes(key)) byKey[key] = member;
		}
		// Keep the order the user added characters in.
		members = keys.map((key) => byKey[key]).filter((m): m is TeamMember => !!m);
		// A failed lookup is also listed in `missing` (for readers that predate
		// `failed`), so take it out of missing here: it gets "could not load"
		// and a Retry, not "not found". A cached answer may have no `failed`.
		const failedNow = (data.failed ?? []).filter((k) => keys.includes(k));
		const notFound = data.missing.filter(
			(k) => keys.includes(k) && !failedNow.includes(k) && !missing.includes(k)
		);
		missing = [...missing.filter((k) => keys.includes(k) && !failedNow.includes(k)), ...notFound];
		failed = [...failed.filter((k) => keys.includes(k) && !failedNow.includes(k)), ...failedNow];
		if (!levelChosen && members.length > 0) level = suggestTeamLevel(members);
		track('team_plan', String(members.length));
		syncUrl();
	}

	function addKey(key: string) {
		if (full || keys.includes(key)) return;
		keys = [...keys, key];
		syncUrl();
		void load([key]);
	}

	function addFromForm(e: SubmitEvent) {
		e.preventDefault();
		const parsed = parseMemberKey(`${region}:${realm}:${name.trim()}`);
		if (!parsed) {
			toast.error('Pick a realm and enter a character name.');
			return;
		}
		const key = memberKey(parsed);
		if (keys.includes(key)) {
			toast.info('That character is already on the team.');
			return;
		}
		name = '';
		addKey(key);
	}

	function removeKey(key: string) {
		keys = keys.filter((k) => k !== key);
		members = members.filter((m) => memberKey(m) !== key);
		missing = missing.filter((k) => k !== key);
		failed = failed.filter((k) => k !== key);
		if (keys.length === 0) {
			level = null;
			levelChosen = false;
		} else if (!levelChosen && members.length > 0) {
			level = suggestTeamLevel(members);
		}
		syncUrl();
	}

	function changeLevel(delta: number) {
		if (level === null) return;
		level = Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, level + delta));
		levelChosen = true;
		syncUrl();
	}

	function useSuggestedLevel() {
		levelChosen = false;
		if (suggestedLevel !== null) level = suggestedLevel;
		syncUrl();
	}

	async function copyLink() {
		try {
			// Always share the dedicated page: a short link that opens straight on the plan.
			const url = new URL(shareUrl ?? '/team', window.location.origin);
			if (!shareUrl) {
				for (const key of keys) url.searchParams.append('m', key);
				if (levelChosen && level !== null) url.searchParams.set('level', String(level));
			}
			await navigator.clipboard.writeText(url.toString());
			track('share_link');
			toast.success('Link copied.');
		} catch (error) {
			logClientError('teamPlanner', 'Failed to copy link', error);
			toast.error('Could not copy the link.');
		}
	}

	onMount(() => {
		const startKeys = saved ? saved.members : page.url.searchParams.getAll(MEMBER_PARAM);
		const parsedKeys = startKeys
			.map(parseMemberKey)
			.filter((m) => m !== null)
			.map(memberKey);
		keys = Array.from(new Set(parsedKeys)).slice(0, MAX_TEAM_SIZE);
		const startLevel = saved ? saved.level : Number(page.url.searchParams.get(LEVEL_PARAM));
		if (
			typeof startLevel === 'number' &&
			Number.isInteger(startLevel) &&
			startLevel >= MIN_LEVEL &&
			startLevel <= MAX_LEVEL
		) {
			level = startLevel;
			levelChosen = true;
		}
		ready = true;
		if (signedIn) void myWowCharacters.init();
		void load(keys);
	});
</script>

<section
	class="team-planner"
	class:team-planner--standalone={standalone}
	id="team"
	aria-labelledby="team-heading"
>
	{#if standalone}
		<!-- The page's h1 says what this is; this keeps the outline h1, h2, h3. -->
		<h2 id="team-heading" class="sr-only">Team planner</h2>
	{:else}
		<header class="team-header">
			<h2 id="team-heading" class="team-title">Team planner</h2>
			<p class="team-lede">
				Add up to five characters, pick a key level, and see the dungeons ranked by total score
				gained across the group. Share the link with your group.
			</p>
		</header>
	{/if}

	<section class="team" aria-label="Team members">
		<h3 class="col-label">Team ({keys.length}/{MAX_TEAM_SIZE})</h3>

		{#if keys.length > 0}
			<ul class="member-list">
				{#each keys as key (key)}
					{@const member = members.find((m) => memberKey(m) === key)}
					<li class="member" class:member--missing={missing.includes(key)}>
						{#if member}
							<a
								class="member-name member-link"
								href={characterPath(member.region, member.realm, member.name)}
								style={`color: ${classColorVar(member.className, 'inherit')};`}
							>
								{capitalize(member.name)}
							</a>
							<span class="member-meta tabular"
								><ScoreColor score={member.score}>{member.score.toFixed(0)}</ScoreColor></span
							>
						{:else if missing.includes(key)}
							<span class="member-name">{describeKey(key)}</span>
							<span class="member-meta">not found</span>
						{:else if failed.includes(key)}
							<span class="member-name">{describeKey(key)}</span>
							<span class="member-meta">could not load</span>
							<button type="button" class="text-btn" onclick={() => void load([key])}>
								Retry
							</button>
						{:else}
							<span class="member-name">{describeKey(key)}</span>
							<span class="member-meta">loading…</span>
						{/if}
						<button
							type="button"
							class="icon-btn"
							onclick={() => removeKey(key)}
							aria-label={`Remove ${describeKey(key)}`}
						>
							<X class="h-4 w-4" />
						</button>
					</li>
				{/each}
			</ul>
		{/if}

		{#if !full}
			<form class="add-form" onsubmit={addFromForm}>
				<label class="form-field">
					<span class="field-label">Region</span>
					<select
						class="form-control"
						bind:value={region}
						onchange={() => {
							realm = '';
						}}
					>
						<option value="us">US</option>
						<option value="eu">EU</option>
						<option value="tw">TW</option>
						<option value="kr">KR</option>
					</select>
				</label>
				<div class="form-field form-field--grow">
					<label class="field-label" for="team-realm">Realm</label>
					<RealmCombobox
						options={realmsForRegion(region)}
						selectedValue={realm}
						triggerId="team-realm"
						onSelect={(value) => {
							realm = value;
						}}
					/>
				</div>
				<label class="form-field form-field--grow">
					<span class="field-label">Character</span>
					<input
						class="form-control"
						type="text"
						placeholder="Character name"
						maxlength="12"
						autocomplete="off"
						bind:value={name}
					/>
				</label>
				<button type="submit" class="btn btn-primary">Add to team</button>
			</form>

			{#if rosterOptions.length > 0}
				<div class="roster" role="group" aria-labelledby="team-roster-label">
					<span id="team-roster-label" class="field-label">Add one of your characters</span>
					<div class="roster-list">
						{#each rosterOptions as option (option.key)}
							<button
								type="button"
								class="chip"
								onclick={() => addKey(option.key)}
								aria-label={`Add ${capitalize(option.label)} (${option.realmName}, ${option.region.toUpperCase()}) to the team`}
							>
								<span style={`color: ${classColorVar(option.className, 'inherit')};`}>
									{capitalize(option.label)}
								</span>
								{#if sharedRosterNames.includes(option.label.toLowerCase())}
									<span class="chip-realm">{option.realmName}</span>
								{/if}
							</button>
						{/each}
					</div>
				</div>
			{/if}
		{/if}
	</section>

	{#if members.length > 0 && level !== null}
		<section class="plan" aria-labelledby="plan-heading">
			<div class="plan-head">
				<div class="plan-summary">
					<h3 id="plan-heading" class="col-label">Best keys for the group</h3>
					{#if top}
						<p class="plan-answer">
							At <strong>+{level}</strong>, run <strong>{top.dungeon}</strong> first:
							<span class="tabular">+{top.total.toFixed(0)}</span> score across
							{top.gainers}
							{top.gainers === 1 ? 'player' : 'players'}.
						</p>
					{:else}
						<p class="plan-answer">Nobody gains score at +{level}. Raise the key level.</p>
					{/if}
					{#if levelChosen && suggestedLevel !== null && suggestedLevel !== level}
						<button type="button" class="text-btn" onclick={useSuggestedLevel}>
							Back to the suggested +{suggestedLevel}
						</button>
					{/if}
				</div>
				<div class="plan-controls">
					<div class="stepper" role="group" aria-label="Key level">
						<button
							type="button"
							class="icon-btn"
							onclick={() => changeLevel(-1)}
							disabled={level <= MIN_LEVEL}
							aria-label="Lower key level"
						>
							<ArrowDown class="h-5 w-5" />
						</button>
						<span class="stepper-value tabular" aria-live="polite">+{level}</span>
						<button
							type="button"
							class="icon-btn"
							onclick={() => changeLevel(1)}
							disabled={level >= MAX_LEVEL}
							aria-label="Raise key level"
						>
							<ArrowUp class="h-5 w-5" />
						</button>
					</div>
					<button type="button" class="btn btn-ghost" onclick={copyLink}>
						<LinkIcon class="h-4 w-4" />
						Copy share link
					</button>
					{@render actions?.()}
				</div>
			</div>

			<div class="table-wrap">
				<table class="plan-table tabular">
					<thead>
						<tr>
							<th scope="col">Dungeon</th>
							{#each members as member (memberKey(member))}
								<th scope="col" class="num">
									{capitalize(member.name)}
									{#if sharedMemberNames.includes(member.name.toLowerCase())}
										<span class="th-realm">{realmLabel(member.realm)}</span>
									{/if}
								</th>
							{/each}
							<th scope="col" class="num">Team</th>
						</tr>
					</thead>
					<tbody>
						{#each ranked as row (row.dungeon)}
							<tr class:dim={row.total === 0}>
								<th scope="row">{row.dungeon}</th>
								{#each row.gains as gain, i (i)}
									<td class="num">
										{#if gain > 0}
											<span class="gain">+{gain.toFixed(0)}</span>
										{:else}
											<span class="none">—</span>
										{/if}
										<span class="current">
											{row.currentLevels[i] > 0 ? `has +${row.currentLevels[i]}` : 'no run'}
										</span>
									</td>
								{/each}
								<td class="num total">{row.total > 0 ? `+${row.total.toFixed(0)}` : '—'}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<p class="footnote">
				Gains assume the key is timed just inside the timer. Faster clears score slightly more.
			</p>
		</section>
	{:else if keys.length === 0}
		<p class="empty">Add a character to start. The plan appears here.</p>
	{/if}
</section>

<style>
	.team-planner {
		margin-block: clamp(28px, 4vw, 48px);
	}

	.team-planner--standalone {
		margin-block: 0;
	}

	.member-link {
		text-decoration: none;
	}

	.member-link:hover {
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.team-header {
		display: flex;
		flex-direction: column;
		gap: 6px;
		max-width: 72ch;
		padding-bottom: 16px;
	}

	.team-title {
		font-family: var(--font-heading);
		font-size: clamp(1.375rem, 3vw, 1.75rem);
		font-weight: 700;
		line-height: 1.1;
		letter-spacing: -0.02em;
		margin: 0;
	}

	.col-label,
	.field-label {
		font-family: var(--font-body);
		font-size: 0.75rem;
		font-weight: 500;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: hsl(var(--muted-foreground));
		margin: 0;
	}

	.field-label {
		font-size: 0.6875rem;
	}

	.team-lede,
	.empty,
	.footnote {
		font-family: var(--font-body);
		font-size: 0.9375rem;
		line-height: 1.45;
		color: hsl(var(--muted-foreground));
		margin: 0;
	}

	.footnote {
		font-size: 0.8125rem;
	}

	.empty {
		padding-block: 24px;
	}

	.tabular {
		font-variant-numeric: tabular-nums;
	}

	.team,
	.plan {
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: clamp(16px, 2.4vw, 24px);
		border: 1px solid hsl(var(--border));
		border-radius: 12px;
		background: hsl(var(--card));
	}

	.plan {
		margin-top: clamp(16px, 2.4vw, 24px);
	}

	.member-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.member {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		padding: 4px 4px 4px 12px;
		border: 1px solid hsl(var(--border));
		border-radius: 8px;
		font-family: var(--font-body);
		font-size: 0.9375rem;
	}

	.member--missing {
		border-style: dashed;
	}

	.member-name {
		font-weight: 600;
	}

	.member-meta {
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}

	.icon-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 36px;
		height: 36px;
		border: none;
		border-radius: 6px;
		background: transparent;
		color: hsl(var(--muted-foreground));
		cursor: pointer;
	}

	.icon-btn:hover:not(:disabled) {
		color: hsl(var(--foreground));
		background: hsl(var(--muted) / 0.6);
	}

	.icon-btn:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}

	.add-form {
		display: flex;
		align-items: flex-end;
		gap: 12px;
		flex-wrap: wrap;
	}

	.form-field {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 96px;
	}

	.form-field--grow {
		flex: 1 1 200px;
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

	.roster {
		display: flex;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
	}

	.roster-list {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.chip {
		padding: 6px 12px;
		border: 1px solid hsl(var(--border));
		border-radius: 999px;
		background: transparent;
		font-family: var(--font-body);
		font-size: 0.8125rem;
		font-weight: 500;
		cursor: pointer;
	}

	.chip-realm,
	.th-realm {
		font-weight: 400;
		color: hsl(var(--muted-foreground));
	}

	.chip-realm {
		margin-left: 4px;
	}

	.th-realm {
		display: block;
		font-size: 0.6875rem;
	}

	.chip:hover {
		border-color: hsl(var(--primary));
		background: hsl(var(--primary) / 0.08);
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
		background: transparent;
		color: hsl(var(--foreground));
	}

	.btn-primary {
		background: hsl(var(--primary));
		color: hsl(var(--primary-foreground));
	}

	.btn-primary:hover:not(:disabled) {
		background: hsl(var(--primary) / 0.9);
	}

	.btn-ghost {
		border-color: hsl(var(--border));
	}

	.btn-ghost:hover {
		border-color: hsl(var(--foreground));
	}

	.btn:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	.btn:focus-visible,
	.icon-btn:focus-visible,
	.chip:focus-visible,
	.form-control:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	.plan-head {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 16px;
		flex-wrap: wrap;
	}

	.plan-summary {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 0;
	}

	.plan-answer {
		font-family: var(--font-heading);
		font-size: clamp(1.125rem, 2.4vw, 1.5rem);
		font-weight: 500;
		line-height: 1.25;
		margin: 0;
	}

	.plan-answer strong {
		font-weight: 700;
	}

	.text-btn {
		align-self: flex-start;
		padding: 0;
		border: 0;
		background: none;
		font-family: var(--font-body);
		font-size: 0.875rem;
		color: hsl(var(--muted-foreground));
		text-decoration: underline;
		text-underline-offset: 3px;
		cursor: pointer;
	}

	.text-btn:hover {
		color: hsl(var(--foreground));
	}

	.text-btn:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
		border-radius: 2px;
	}

	.plan-controls {
		display: flex;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
	}

	.stepper {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		border: 1px solid hsl(var(--border));
		border-radius: 8px;
		padding: 3px;
	}

	.stepper-value {
		min-width: 3ch;
		text-align: center;
		font-family: var(--font-heading);
		font-size: 1.25rem;
		font-weight: 700;
	}

	.table-wrap {
		overflow-x: auto;
	}

	.plan-table {
		width: 100%;
		border-collapse: collapse;
		font-family: var(--font-body);
		font-size: 0.9375rem;
	}

	.plan-table th,
	.plan-table td {
		padding: 10px 12px 10px 0;
		border-top: 1px solid hsl(var(--border));
		text-align: left;
		white-space: nowrap;
	}

	.plan-table thead th {
		border-top: none;
		font-size: 0.75rem;
		font-weight: 500;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: hsl(var(--muted-foreground));
	}

	.plan-table tbody th {
		font-weight: 600;
	}

	.plan-table .num {
		text-align: right;
		padding-right: 0;
		padding-left: 16px;
	}

	.gain {
		font-weight: 600;
		color: hsl(var(--foreground));
	}

	.none {
		color: hsl(var(--muted-foreground));
	}

	.current {
		display: block;
		font-size: 0.75rem;
		color: hsl(var(--muted-foreground));
	}

	.total {
		font-family: var(--font-heading);
		font-size: 1.125rem;
		font-weight: 700;
		color: hsl(var(--link));
	}

	tr.dim th,
	tr.dim .total {
		color: hsl(var(--muted-foreground));
		font-weight: 400;
	}

	@media (max-width: 520px) {
		.add-form .btn {
			width: 100%;
		}
	}
</style>
