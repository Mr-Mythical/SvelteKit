<script lang="ts">
	import { untrack } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { TEAM_NAME_MAX } from '$lib/calculations/savedTeam';

	interface Props {
		/** Opens and closes the dialog. Closing it (Escape, Cancel, backdrop) sets it back to false. */
		open: boolean;
		title: string;
		/** A line under the name field. */
		hint?: string;
		submitLabel: string;
		initialName?: string;
		/** Returns an error to show, or null when done (the dialog then closes). */
		onsubmit: (name: string) => Promise<string | null>;
	}

	let {
		open = $bindable(false),
		title,
		hint,
		submitLabel,
		initialName = '',
		onsubmit
	}: Props = $props();

	const uid = $props.id();
	let dialog = $state<HTMLDialogElement>();
	let name = $state('');
	let error = $state<string | null>(null);
	let busy = $state(false);

	$effect(() => {
		if (!dialog) return;
		if (open && !dialog.open) {
			name = untrack(() => initialName);
			error = null;
			dialog.showModal();
		} else if (!open && dialog.open) {
			dialog.close();
		}
	});

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (busy) return;
		const trimmed = name.trim();
		if (!trimmed) {
			error = 'Give the team a name.';
			return;
		}
		busy = true;
		try {
			error = await onsubmit(trimmed);
		} finally {
			busy = false;
		}
		if (!error) {
			open = false;
		} else if (!dialog?.open) {
			// Escape can still close the dialog while saving (browsers let a
			// second Escape through even when cancel is blocked), so a failed
			// save must not end up hidden inside a closed dialog.
			toast.error(error);
		}
	}

	/** Escape fires cancel first; while saving, keep the dialog open. */
	function blockCancelWhileBusy(e: Event) {
		if (busy) e.preventDefault();
	}

	/** A click on the dialog itself, not its content, is a click on the backdrop. */
	function closeOnBackdrop(e: MouseEvent) {
		if (e.target === dialog && !busy) open = false;
	}
</script>

<!-- Escape already closes a modal dialog; the click is only the backdrop. -->
<dialog
	bind:this={dialog}
	class="name-dialog"
	aria-labelledby={`${uid}-title`}
	oncancel={blockCancelWhileBusy}
	onclose={() => (open = false)}
	onclick={closeOnBackdrop}
>
	<form class="name-form" onsubmit={submit}>
		<h2 id={`${uid}-title`} class="name-title">{title}</h2>
		<label class="name-field">
			<span class="name-label">Team name</span>
			<input
				class="name-input"
				type="text"
				placeholder="Tuesday crew"
				maxlength={TEAM_NAME_MAX}
				autocomplete="off"
				required
				bind:value={name}
			/>
		</label>
		{#if hint}<p class="name-hint">{hint}</p>{/if}
		{#if error}<p class="name-error" role="alert">{error}</p>{/if}
		<div class="name-actions">
			<button type="button" class="btn btn-ghost" onclick={() => (open = false)} disabled={busy}>
				Cancel
			</button>
			<button type="submit" class="btn btn-primary" disabled={busy}>
				{busy ? 'Saving…' : submitLabel}
			</button>
		</div>
	</form>
</dialog>

<style>
	.name-dialog {
		width: min(440px, calc(100vw - 32px));
		/* The CSS reset zeroes margins; auto margins centre a modal dialog. */
		margin: auto;
		padding: 0;
		border: 1px solid hsl(var(--border));
		border-radius: 12px;
		background: hsl(var(--card));
		color: hsl(var(--foreground));
	}

	.name-dialog::backdrop {
		background: rgb(0 0 0 / 0.55);
	}

	.name-form {
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: 20px;
	}

	.name-title {
		font-family: var(--font-heading);
		font-size: 1.25rem;
		font-weight: 700;
		letter-spacing: -0.01em;
		margin: 0;
	}

	.name-field {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.name-label {
		font-family: var(--font-body);
		font-size: 0.6875rem;
		font-weight: 500;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: hsl(var(--muted-foreground));
	}

	.name-input {
		min-height: 44px;
		padding: 8px 12px;
		border: 1px solid hsl(var(--border));
		border-radius: 6px;
		background: hsl(var(--background));
		color: hsl(var(--foreground));
		font-family: var(--font-body);
		font-size: 1rem;
	}

	.name-hint,
	.name-error {
		font-family: var(--font-body);
		font-size: 0.875rem;
		line-height: 1.45;
		color: hsl(var(--muted-foreground));
		margin: 0;
	}

	/* The theme's --destructive is a background tone; as text it is too faint. */
	.name-error {
		color: hsl(0 70% 40%);
	}

	:global(.dark) .name-error {
		color: hsl(0 85% 72%);
	}

	.name-actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
		flex-wrap: wrap;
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

	.btn-ghost:hover:not(:disabled) {
		border-color: hsl(var(--foreground));
	}

	.btn:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	.btn:focus-visible,
	.name-input:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}
</style>
