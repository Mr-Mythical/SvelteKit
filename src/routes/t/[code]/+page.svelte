<script lang="ts">
	import { page } from '$app/state';
	import { goto, invalidate } from '$app/navigation';
	import { toast, Toaster } from 'svelte-sonner';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import Save from '@lucide/svelte/icons/save';
	import SEO from '../../../components/seo.svelte';
	import Footer from '../../../components/layout/footer.svelte';
	import TeamPlanner from '../../../components/calculator/teamPlanner.svelte';
	import SaveTeamButton from '../../../components/calculator/saveTeamButton.svelte';
	import TeamNameDialog from '../../../components/calculator/teamNameDialog.svelte';
	import { parseMemberKey } from '$lib/calculations/teamPlan';
	import { sameTeam } from '$lib/calculations/savedTeam';
	import { logClientError } from '$lib/clientLog';
	import { accountChanged } from '$lib/account/accountStore.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const team = $derived(data.team);
	const signedIn = $derived(!!page.data.session?.user);
	const memberNames = $derived(
		team.members
			.map((key) => parseMemberKey(key)?.name ?? key)
			.map((name) => name.charAt(0).toUpperCase() + name.slice(1))
			.join(', ')
	);

	// What the planner shows now. It reports the saved team as soon as it starts.
	// svelte-ignore state_referenced_locally
	let current = $state({ keys: data.team.members, level: data.team.level });
	const dirty = $derived(!sameTeam({ members: current.keys, level: current.level }, team));

	let saving = $state(false);
	let renaming = $state(false);
	let deleting = $state(false);

	async function errorFrom(response: Response, fallback: string): Promise<string> {
		const body = (await response.json().catch(() => null)) as { error?: string } | null;
		return body?.error ?? fallback;
	}

	async function saveChanges() {
		if (current.keys.length === 0) return;
		saving = true;
		try {
			const response = await fetch(`/api/teams/${team.code}`, {
				method: 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ members: current.keys, level: current.level })
			});
			if (!response.ok) {
				toast.error(await errorFrom(response, 'Could not save the team. Try again shortly.'));
				return;
			}
			accountChanged();
			await invalidate('app:saved-team');
			toast.success('Saved. Everyone with the link sees the new team.');
		} catch (error) {
			logClientError('savedTeam', 'Failed to save changes', error);
			toast.error('Could not save the team. Try again shortly.');
		} finally {
			saving = false;
		}
	}

	async function rename(name: string): Promise<string | null> {
		try {
			const response = await fetch(`/api/teams/${team.code}`, {
				method: 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ name })
			});
			if (!response.ok) return errorFrom(response, 'Could not rename the team.');
			accountChanged();
			await invalidate('app:saved-team');
			return null;
		} catch (error) {
			logClientError('savedTeam', 'Failed to rename', error);
			return 'Could not rename the team. Try again shortly.';
		}
	}

	async function deleteTeam() {
		if (!confirm(`Delete ${team.name}? The link stops working for everyone you shared it with.`)) {
			return;
		}
		deleting = true;
		try {
			const response = await fetch(`/api/teams/${team.code}`, { method: 'DELETE' });
			if (!response.ok) {
				toast.error(await errorFrom(response, 'Could not delete the team.'));
				deleting = false;
				return;
			}
			accountChanged();
			await goto('/team');
			toast.success('Team deleted.');
		} catch (error) {
			logClientError('savedTeam', 'Failed to delete', error);
			toast.error('Could not delete the team. Try again shortly.');
			deleting = false;
		}
	}
</script>

<SEO
	title={`${team.name}: Mythic+ team plan | Mr. Mythical`}
	description={`Which Mythic+ dungeons lift the whole group's score, for ${memberNames}.`}
	robots="noindex"
/>

<main class="container mx-auto px-4 py-8">
	<header class="page-header">
		<p class="page-eyebrow">Saved team</p>
		<h1 class="page-title">{team.name}</h1>
		<p class="page-lede">
			The keys that lift the whole group's Mythic+ score. This link stays the same all season.
			Planning another group? <a class="page-link" href="/team">Open the team planner.</a>
		</p>
		{#if data.owner}
			<div class="owner-actions">
				<button type="button" class="btn btn-ghost" onclick={() => (renaming = true)}>
					<Pencil class="h-4 w-4" />
					Rename
				</button>
				<button type="button" class="btn btn-ghost" onclick={deleteTeam} disabled={deleting}>
					<Trash2 class="h-4 w-4" />
					{deleting ? 'Deleting…' : 'Delete'}
				</button>
			</div>
		{/if}
	</header>

	{#key team.code}
		<TeamPlanner
			standalone
			saved={{ members: team.members, level: team.level }}
			shareUrl={dirty ? null : team.path}
			onchange={(state) => (current = state)}
		>
			{#snippet actions()}
				{#if data.owner}
					{#if dirty && current.keys.length > 0}
						<button type="button" class="btn btn-primary" onclick={saveChanges} disabled={saving}>
							<Save class="h-4 w-4" />
							{saving ? 'Saving…' : 'Save changes'}
						</button>
					{/if}
				{:else if signedIn}
					<SaveTeamButton
						members={current.keys}
						level={current.level}
						label="Save a copy"
						defaultName={team.name}
						kind="copy"
					/>
				{/if}
			{/snippet}
		</TeamPlanner>
	{/key}

	{#if data.discordInstallUrl}
		<section class="discord" aria-labelledby="discord-heading">
			<h2 id="discord-heading" class="discord-title">This week's key, in Discord</h2>
			<p class="discord-text">
				Type <code>/team {team.code}</code> in your group's Discord and the Mr. Mythical bot posts the
				key that gives the group the most score this week.
			</p>
			<a class="btn btn-ghost" href={data.discordInstallUrl} rel="noopener" target="_blank">
				Add the bot to your server
			</a>
		</section>
	{/if}

	{#if data.owner}
		<TeamNameDialog
			bind:open={renaming}
			title="Rename team"
			submitLabel="Rename"
			initialName={team.name}
			onsubmit={rename}
		/>
	{/if}
	<Toaster richColors />
</main>
<Footer />

<style>
	.page-header {
		display: flex;
		flex-direction: column;
		gap: 6px;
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
		line-height: 1.08;
		letter-spacing: -0.02em;
		color: hsl(var(--foreground));
		margin: 0;
		overflow-wrap: anywhere;
	}

	.page-lede,
	.discord-text {
		font-family: var(--font-body);
		font-size: 0.9375rem;
		line-height: 1.45;
		color: hsl(var(--muted-foreground));
		margin: 0;
	}

	.page-link {
		color: hsl(var(--link));
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.owner-actions {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
		padding-top: 8px;
	}

	.discord {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 10px;
		max-width: 72ch;
		margin-top: clamp(28px, 4vw, 40px);
	}

	.discord-title {
		font-family: var(--font-heading);
		font-size: 1.25rem;
		font-weight: 700;
		letter-spacing: -0.01em;
		margin: 0;
	}

	code {
		font-family: var(--font-mono, ui-monospace, monospace);
		font-size: 0.875em;
		padding: 1px 5px;
		border-radius: 4px;
		background: hsl(var(--muted));
		color: hsl(var(--foreground));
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
		text-decoration: none;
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

	.btn-ghost:hover:not(:disabled) {
		border-color: hsl(var(--foreground));
	}

	.btn:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	.btn:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}
</style>
