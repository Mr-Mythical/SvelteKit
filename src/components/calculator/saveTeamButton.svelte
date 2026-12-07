<script lang="ts">
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { signIn } from '@auth/sveltekit/client';
	import { toast } from 'svelte-sonner';
	import BookmarkPlus from '@lucide/svelte/icons/bookmark-plus';
	import TeamNameDialog from './teamNameDialog.svelte';
	import type { SavedTeamSummary } from '$lib/calculations/savedTeam';
	import { logClientError } from '$lib/clientLog';
	import { track } from '$lib/analytics/client';
	import { accountChanged } from '$lib/account/accountStore.svelte';

	interface Props {
		/** Member keys, `region:realm:name`. */
		members: string[];
		/** A level the user picked, or null to suggest one each time. */
		level: number | null;
		label?: string;
		defaultName?: string;
		/** `copy` when saving someone else's team as your own. */
		kind?: 'new' | 'copy';
	}

	let { members, level, label = 'Save team', defaultName = '', kind = 'new' }: Props = $props();

	const FAILED = 'Could not save the team. Try again shortly.';
	const signedIn = $derived(!!page.data.session?.user);
	let open = $state(false);
	let signingIn = $state(false);

	async function save(name: string): Promise<string | null> {
		try {
			const response = await fetch('/api/teams', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ name, members, level })
			});
			const body = (await response.json().catch(() => null)) as
				| (Partial<SavedTeamSummary> & { error?: string })
				| null;
			if (!response.ok || !body?.path) return body?.error ?? FAILED;
			track('team_saved', kind);
			accountChanged();
			await goto(body.path);
			toast.success('Saved. This link stays the same all season.');
			return null;
		} catch (error) {
			logClientError('saveTeam', 'Failed to save team', error);
			return FAILED;
		}
	}

	async function signInToSave() {
		track('sign_in_click', 'save_team');
		signingIn = true;
		try {
			await signIn('battlenet');
		} catch (error) {
			logClientError('saveTeam', 'Sign in failed before redirect', error);
			signingIn = false;
		}
	}
</script>

{#if signedIn}
	<button
		type="button"
		class="btn btn-ghost"
		onclick={() => (open = true)}
		disabled={members.length === 0}
	>
		<BookmarkPlus class="h-4 w-4" />
		{label}
	</button>
	<TeamNameDialog
		bind:open
		title={kind === 'copy' ? 'Save a copy of this team' : 'Save this team'}
		hint="You get a short link that stays the same all season. Post it once in your group chat."
		submitLabel="Save team"
		initialName={defaultName}
		onsubmit={save}
	/>
{:else}
	<button type="button" class="btn btn-ghost" onclick={signInToSave} disabled={signingIn}>
		<BookmarkPlus class="h-4 w-4" />
		{signingIn ? 'Redirecting to Battle.net…' : 'Sign in to save'}
	</button>
{/if}

<style>
	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		min-height: 44px;
		padding: 10px 14px;
		border: 1px solid hsl(var(--border));
		border-radius: 6px;
		font-family: var(--font-body);
		font-size: 0.875rem;
		font-weight: 500;
		cursor: pointer;
		background: transparent;
		color: hsl(var(--foreground));
	}

	.btn:hover:not(:disabled) {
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
