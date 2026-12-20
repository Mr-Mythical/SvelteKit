<script module lang="ts">
	export interface GoalCharacter {
		characterName: string;
		region: string;
		realm: string;
		className: string | null;
	}

	/** Saves a goal; true when it was saved. The goal tracker does it, with its own messages. */
	export type SaveGoal = (character: GoalCharacter, targetScore: number) => Promise<boolean>;

	/**
	 * A target chosen before signing in. Battle.net sends the player back to
	 * the character, and this brings back the score they had picked for it.
	 */
	const PENDING_KEY = 'mrm:pending-goal';
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { signIn } from '@auth/sveltekit/client';
	import { toast } from 'svelte-sonner';
	import Target from '@lucide/svelte/icons/target';
	import type { ScoreGoal } from '$lib/db/scoreGoals';
	import { nextMilestone } from '$lib/calculations/characterProfile';
	import { characterHref, MAX_TARGET_SCORE } from '$lib/calculations/calculatorState';
	import { memberKey } from '$lib/calculations/teamPlan';
	import { logClientError } from '$lib/clientLog';
	import { track } from '$lib/analytics/client';

	interface Props {
		/** The character on the calculator. */
		character: GoalCharacter;
		/** Its score as imported, not the total of an edited table. */
		score: number;
		/** The target typed in the calculator, if any. */
		target: number | undefined;
		goals: ScoreGoal[];
		onSave: SaveGoal;
	}

	let { character, score, target, goals, onSave }: Props = $props();

	let saving = $state(false);
	let signingIn = $state(false);
	let pending = $state<{ key: string; target: number } | null>(null);

	const signedIn = $derived(!!page.data.session?.user);
	const key = $derived(
		memberKey({ region: character.region, realm: character.realm, name: character.characterName })
	);
	const goal = $derived(
		goals.find(
			(g) => memberKey({ region: g.region, realm: g.realm, name: g.characterName }) === key
		)
	);

	/** A typed target, the one picked before signing in, or the next hundred. */
	const suggested = $derived.by(() => {
		const usable = (value: number | undefined) =>
			value !== undefined && value > score && value <= MAX_TARGET_SCORE;
		const typed = target === undefined ? undefined : Math.ceil(target);
		if (usable(typed)) return typed;
		if (pending?.key === key && usable(pending.target)) return pending.target;
		// With a goal already saved, only a target the player typed is worth offering.
		if (goal && goal.targetScore > score) return undefined;
		const next = nextMilestone(score);
		return usable(next) ? next : undefined;
	});
	const offer = $derived(suggested !== goal?.targetScore ? suggested : undefined);

	onMount(() => {
		try {
			const stored = sessionStorage.getItem(PENDING_KEY);
			sessionStorage.removeItem(PENDING_KEY);
			const value = stored ? (JSON.parse(stored) as { key?: unknown; target?: unknown }) : null;
			if (typeof value?.key === 'string' && typeof value.target === 'number') {
				pending = { key: value.key, target: value.target };
			}
		} catch {
			// Storage blocked or unreadable: the next hundred is offered instead.
		}
	});

	async function save(targetScore: number) {
		if (saving) return;
		saving = true;
		try {
			if (await onSave(character, targetScore)) pending = null;
		} finally {
			saving = false;
		}
	}

	async function signInToSave(targetScore: number) {
		track('sign_in_click', 'goal_prompt');
		signingIn = true;
		try {
			sessionStorage.setItem(PENDING_KEY, JSON.stringify({ key, target: targetScore }));
		} catch {
			// Storage blocked: the player comes back to the character all the same.
		}
		try {
			// A typed target takes the character out of the address, so name it again.
			await signIn('battlenet', { redirectTo: characterHref(window.location.href, character) });
		} catch (error) {
			logClientError('goalPrompt', 'Sign in failed before redirect', error);
			toast.error('Could not reach Battle.net. Try again shortly.');
			signingIn = false;
		}
	}
</script>

{#if goal || offer !== undefined}
	<div class="goal-prompt">
		{#if goal}
			<p class="copy">
				{goal.targetScore > score ? 'Tracking a goal of' : 'Reached the goal of'}
				<strong class="tabular">{goal.targetScore}</strong>.
				<a class="link" href="#goals-heading">See progress</a>
			</p>
		{:else}
			<p class="copy">
				{signedIn ? 'Save a goal' : 'Sign in to save a goal'} and see which keys to time next each time
				you come back.
			</p>
		{/if}
		{#if offer !== undefined}
			{@const value = offer}
			<button
				type="button"
				class="save"
				disabled={saving || signingIn}
				onclick={() => (signedIn ? save(value) : signInToSave(value))}
			>
				<Target class="h-4 w-4" />
				{#if signingIn}
					Redirecting to Battle.net…
				{:else if saving}
					Saving…
				{:else}
					{goal ? 'Change goal to' : 'Track'} {value}{goal ? '' : ' as my goal'}
				{/if}
			</button>
		{/if}
	</div>
{/if}

<style>
	.goal-prompt {
		display: flex;
		flex-direction: column;
		gap: 10px;
		margin-top: 14px;
		padding-top: 14px;
		border-top: 1px solid hsl(var(--border));
	}

	.copy {
		margin: 0;
		font-family: var(--font-body);
		font-size: 0.8125rem;
		line-height: 1.45;
		color: hsl(var(--muted-foreground));
	}

	.copy strong {
		color: hsl(var(--foreground));
	}

	.link {
		font-weight: 600;
		color: hsl(var(--link));
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.save {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		min-height: 44px;
		padding: 10px 14px;
		border: 1px solid hsl(var(--border));
		border-radius: 6px;
		background: transparent;
		color: hsl(var(--foreground));
		font-family: var(--font-body);
		font-size: 0.875rem;
		font-weight: 500;
		cursor: pointer;
	}

	.save:hover:not(:disabled) {
		border-color: hsl(var(--foreground));
	}

	.save:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	.save:disabled {
		opacity: 0.6;
		cursor: default;
	}

	.tabular {
		font-variant-numeric: tabular-nums;
	}
</style>
