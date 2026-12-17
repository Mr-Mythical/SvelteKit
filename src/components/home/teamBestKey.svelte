<script lang="ts">
	/**
	 * The key that adds the most score across a saved team, at the team's
	 * level or the suggested one. Looked up in the browser from the team-plan
	 * API, which browsers and Cloudflare's edge keep for five minutes, except
	 * an answer where a lookup failed.
	 */
	import { logClientError } from '$lib/clientLog';
	import type { SavedTeamSummary } from '$lib/calculations/savedTeam';
	import { suggestTeamLevel, teamGainsAtLevel, type TeamMember } from '$lib/calculations/teamPlan';

	let { team }: { team: SavedTeamSummary } = $props();

	type Status =
		| { kind: 'loading' }
		| { kind: 'failed' }
		| {
				kind: 'ready';
				level: number;
				dungeon: string;
				total: number;
				gainers: number;
				/** Every member of the team, found or not. */
				size: number;
				/**
				 * Members the API could not load: not found, hidden, or a lookup that
				 * failed. The API lists failed keys under `failed` and, today, under
				 * `missing` as well; both lists are read and merged so a key is counted
				 * once whichever list it shows up in.
				 */
				missing: number;
		  };

	let status = $state<Status>({ kind: 'loading' });

	$effect(() => {
		const query = team.members.map((m) => `m=${encodeURIComponent(m)}`).join('&');
		const fixedLevel = team.level;
		let cancelled = false;
		status = { kind: 'loading' };
		(async () => {
			try {
				const response = await fetch(`/api/team-plan?${query}`);
				if (!response.ok) throw new Error(`team plan ${response.status}`);
				const body = (await response.json()) as {
					members: TeamMember[];
					missing?: string[];
					failed?: string[];
				};
				if (cancelled) return;
				const missing = new Set([...(body.missing ?? []), ...(body.failed ?? [])]).size;
				const level = fixedLevel ?? suggestTeamLevel(body.members);
				const best = body.members.length ? teamGainsAtLevel(body.members, level)[0] : undefined;
				// With no member found there is no key to show. That case keeps the
				// "right now" wording, which fits a failed lookup as well as a team
				// whose characters can no longer be found.
				status = best
					? {
							kind: 'ready',
							level,
							dungeon: best.dungeon,
							total: best.total,
							gainers: best.gainers,
							size: body.members.length + missing,
							missing
						}
					: { kind: 'failed' };
			} catch (error) {
				if (cancelled) return;
				status = { kind: 'failed' };
				logClientError('home', 'team best key failed', error);
			}
		})();
		return () => {
			cancelled = true;
		};
	});
</script>

<h3 class="tile-label">Team: {team.name}</h3>
{#if status.kind === 'loading'}
	<p class="tile-note">Finding the best key…</p>
{:else if status.kind === 'failed'}
	<p class="tile-note">The team's keys can't be loaded right now.</p>
{:else if status.total > 0}
	<p class="tile-key"><span class="level">+{status.level}</span> {status.dungeon}</p>
	<p class="tile-note">
		+{Math.round(status.total)} score across {status.gainers} of {status.size}
		{status.size === 1 ? 'character' : 'characters'}
	</p>
{:else}
	<p class="tile-note">
		No dungeon adds score for this team at +{status.level}. Try a higher key in the planner.
	</p>
{/if}
{#if status.kind === 'ready' && status.missing > 0}
	<p class="tile-note">
		{status.missing}
		{status.missing === 1 ? "character couldn't" : "characters couldn't"} be loaded.
	</p>
{/if}
<a class="tile-link" href={team.path}>Open the team plan</a>
