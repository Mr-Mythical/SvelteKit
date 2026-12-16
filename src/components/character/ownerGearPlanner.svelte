<script lang="ts">
	/**
	 * Owner-only gear plans on a character page: crest upgrades from the
	 * player's crest counts, and Great Vault picks from a pasted addon export.
	 * Inputs stay in this browser (localStorage), nothing is sent to the server.
	 */
	import { untrack } from 'svelte';
	import type { ArmoryCharacterResponse } from '$lib/gearing/armory';
	import type { LoadedGameData } from '$lib/gearing/loadGameData';
	import {
		characterScoring,
		crestCurrencies,
		crestPlan,
		unmodelledSpecReason,
		vaultPlan,
		type VaultPlan
	} from '$lib/gearing/characterPlans';
	import { slotLabel, type CrestPlanResult } from '$lib/gearing/crests';
	import { formatDelta } from '$lib/gearing/model';
	import { logClientError } from '$lib/clientLog';

	interface Props {
		gameData: LoadedGameData | null;
		character: ArmoryCharacterResponse;
		/** Unique per character, for remembering inputs in this browser. */
		storageKey: string;
	}

	let { gameData, character, storageKey }: Props = $props();

	const scoring = $derived(gameData ? characterScoring(gameData, character) : null);
	const currencies = $derived(gameData ? crestCurrencies(gameData) : []);

	let balances = $state<Record<number, number>>({});
	let crests = $state<CrestPlanResult | null>(null);

	/**
	 * One row per worn piece: consecutive rank upgrades on the same piece are
	 * merged. Rows go by equipped slot, not item id, so two worn copies of one
	 * item (two identical rings) are planned and shown separately.
	 */
	const crestRows = $derived.by(() => {
		if (!crests) return [];
		const steps = crests.steps;
		const rows: {
			equippedIndex: number;
			itemId: number;
			name: string;
			fromLevel: number;
			toLevel: number;
			cost: Map<number, number>;
			dps: number;
		}[] = [];
		for (const step of steps) {
			let row = rows.find((r) => r.equippedIndex === step.equippedIndex);
			if (!row) {
				// When another worn copy of this item is in the plan too, number the
				// copies in equipped order ('Finger 1', 'Finger 2'): both share a slot
				// type, so the slot name alone would not tell them apart.
				const copies = [
					...new Set(steps.filter((s) => s.itemId === step.itemId).map((s) => s.equippedIndex))
				].sort((a, b) => a - b);
				const name =
					copies.length > 1
						? `${step.name} (${slotLabel(step.equipLoc)} ${copies.indexOf(step.equippedIndex) + 1})`
						: step.name;
				row = {
					equippedIndex: step.equippedIndex,
					itemId: step.itemId,
					name,
					fromLevel: step.fromLevel,
					toLevel: step.toLevel,
					cost: new Map(),
					dps: 0
				};
				rows.push(row);
			}
			row.toLevel = Math.max(row.toLevel, step.toLevel);
			row.fromLevel = Math.min(row.fromLevel, step.fromLevel);
			row.cost.set(step.currencyId, (row.cost.get(step.currencyId) ?? 0) + step.crestCost);
			row.dps += step.dpsDelta;
		}
		return rows.sort((a, b) => b.dps - a.dps);
	});
	let exportText = $state('');
	let vault = $state<VaultPlan | null>(null);

	function crestName(id: number): string {
		return (
			currencies
				.find((c) => c.id === id)
				?.name.replace(/\s*Mistcrest$/, '')
				.trim() ?? 'crest'
		);
	}

	function save() {
		try {
			localStorage.setItem(`mm:crests:${storageKey}`, JSON.stringify(balances));
			localStorage.setItem(`mm:export:${storageKey}`, exportText);
		} catch {
			// Private mode or full storage: the plan still works for this visit.
		}
	}

	function planCrests(e: SubmitEvent) {
		e.preventDefault();
		if (!gameData || !scoring) return;
		try {
			crests = crestPlan(gameData, scoring, $state.snapshot(balances));
			save();
		} catch (error) {
			logClientError('ownerGearPlanner', 'crest plan failed', error);
			crests = null;
		}
	}

	function planVault(e: SubmitEvent) {
		e.preventDefault();
		if (!gameData || !scoring) return;
		try {
			vault = vaultPlan(gameData, exportText, scoring.spec);
			save();
		} catch (error) {
			logClientError('ownerGearPlanner', 'vault plan failed', error);
			vault = { kind: 'error', message: 'Could not score that export.' };
		}
	}

	// The saved inputs of this character, read again when the planner is given
	// another one: one character's crests and export are never shown on, or
	// saved under, another's page.
	$effect(() => {
		const key = storageKey;
		untrack(() => {
			balances = {};
			exportText = '';
			crests = null;
			vault = null;
			try {
				const raw = localStorage.getItem(`mm:crests:${key}`);
				if (raw) balances = JSON.parse(raw) as Record<number, number>;
				exportText = localStorage.getItem(`mm:export:${key}`) ?? '';
			} catch {
				// Ignore unreadable saved inputs.
			}
		});
	});
</script>

<div class="planner">
	<h3 class="sub-title">Your crests and Great Vault</h3>
	{#if !gameData}
		<p class="muted">Loading the gear model…</p>
	{:else if !scoring}
		<p class="muted">{unmodelledSpecReason(character)}</p>
	{:else}
		<div class="planner-grid">
			<form class="block" onsubmit={planCrests}>
				<p class="block-title">Crest upgrades</p>
				<p class="muted small">
					Enter your crests and get the upgrades with the most DPS per crest.
				</p>
				<div class="crest-inputs">
					{#each currencies as currency (currency.id)}
						<label class="crest-field">
							<span class="small">{crestName(currency.id)}</span>
							<input
								class="control tabular"
								type="number"
								min="0"
								max="9999"
								inputmode="numeric"
								value={balances[currency.id] ?? ''}
								oninput={(e) => {
									const text = e.currentTarget.value;
									// An emptied box stays empty (a missing count plans as none),
									// rather than getting a 0 put back while the player types.
									const next = { ...balances };
									if (text === '') delete next[currency.id];
									else next[currency.id] = Math.max(0, Number(text) || 0);
									balances = next;
								}}
							/>
						</label>
					{/each}
				</div>
				<button class="btn" type="submit">Plan crest upgrades</button>

				{#if crests}
					{#if crests.steps.length === 0}
						<p class="muted small">
							{crests.warnings[0] ?? 'No affordable upgrade adds DPS with these crests.'}
						</p>
					{:else}
						<ol class="plan-list">
							{#each crestRows as row (row.equippedIndex)}
								<li class="plan-row">
									<span class="plan-name">{row.name}</span>
									<span class="muted small tabular">
										{row.fromLevel} → {row.toLevel} · {[...row.cost]
											.map(([id, n]) => `${n} ${crestName(id)}`)
											.join(', ')}
									</span>
									<span class="plan-gain tabular">{formatDelta(row.dps)}</span>
								</li>
							{/each}
						</ol>
						<p class="small">
							Total <strong class="tabular">{formatDelta(crests.totalDps)} DPS</strong>
						</p>
					{/if}
				{/if}
			</form>

			<form class="block" onsubmit={planVault}>
				<p class="block-title">Great Vault</p>
				<p class="muted small">
					Open the vault in-game, run <code>/mrdps export</code> from the DPS Predictor addon, and paste
					it here.
				</p>
				<textarea
					class="control export"
					rows="4"
					placeholder="Paste the export"
					spellcheck="false"
					bind:value={exportText}
				></textarea>
				<button class="btn" type="submit" disabled={!exportText.trim()}>Rank vault choices</button>

				{#if vault?.kind === 'error'}
					<p class="error small" role="alert">{vault.message}</p>
				{:else if vault?.kind === 'ok'}
					<ol class="plan-list">
						{#each vault.rows as row, i (i)}
							<li class="plan-row">
								<span class="plan-name">{row.piece.name ?? `Item ${row.piece.itemId}`}</span>
								<span class="muted small">
									{row.slotLabel}
								</span>
								<span class="plan-gain tabular">{formatDelta(row.delta)}</span>
							</li>
						{/each}
					</ol>
					{#if vault.warnings.length > 0}
						<p class="muted small">{vault.warnings[0]}</p>
					{/if}
				{/if}
			</form>
		</div>
		<p class="muted small">Saved in this browser only.</p>
	{/if}
</div>

<style>
	.planner {
		margin-top: 28px;
	}

	.sub-title,
	.block-title {
		font-family: var(--font-body);
		font-size: 0.75rem;
		font-weight: 500;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: hsl(var(--muted-foreground));
		margin: 0 0 10px;
	}

	.block-title {
		color: hsl(var(--foreground));
		margin-bottom: 4px;
	}

	.planner-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: clamp(20px, 4vw, 48px);
	}

	.block {
		display: flex;
		flex-direction: column;
		gap: 10px;
		min-width: 0;
	}

	.muted {
		color: hsl(var(--muted-foreground));
		margin: 0;
	}

	.small {
		font-size: 0.8125rem;
		margin: 0;
	}

	.crest-inputs {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
		gap: 8px;
	}

	.crest-field {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.control {
		min-height: 40px;
		padding: 6px 10px;
		border: 1px solid hsl(var(--border));
		border-radius: 6px;
		background: hsl(var(--background));
		color: hsl(var(--foreground));
		font-size: 0.9375rem;
		width: 100%;
	}

	.export {
		font-family: ui-monospace, monospace;
		font-size: 0.75rem;
		resize: vertical;
	}

	.btn {
		align-self: flex-start;
		min-height: 40px;
		padding: 8px 14px;
		border: 1px solid hsl(var(--border));
		border-radius: 6px;
		background: transparent;
		color: hsl(var(--foreground));
		font-size: 0.875rem;
		font-weight: 500;
		cursor: pointer;
	}

	.btn:hover:not(:disabled) {
		border-color: hsl(var(--foreground));
	}

	.btn:disabled {
		opacity: 0.55;
		cursor: not-allowed;
	}

	.control:focus-visible,
	.btn:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	.plan-list {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.plan-row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 2px 12px;
		padding: 8px 0;
		border-top: 1px solid hsl(var(--border));
	}

	.plan-name {
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.plan-row .muted {
		grid-column: 1;
	}

	.plan-gain {
		grid-column: 2;
		grid-row: 1 / span 2;
		align-self: center;
		font-weight: 600;
		color: hsl(var(--link));
	}

	.error {
		color: hsl(var(--destructive));
	}

	@media (max-width: 800px) {
		.planner-grid {
			grid-template-columns: 1fr;
		}
	}
</style>
