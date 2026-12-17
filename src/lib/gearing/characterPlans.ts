/**
 * Plans for a Battle.net character on its profile page, built on the gearing
 * dashboard's model: farm picks, crest upgrades, and Great Vault picks from a
 * pasted addon export. Browser only (needs the loaded game data).
 */
import {
	armoryToEquippedPieces,
	resolveArmoryEquipment,
	type ArmoryCharacterResponse
} from './armory';
import { planCrestUpgrades, type CrestBalances, type CrestPlanResult } from './crests';
import { MISSING_VERSION_WARNING, parseAddonExport } from './export';
import { hasCombatStats, sumEquippedCombatStats } from './gearStats';
import type { ResolvedItem } from './itemDb';
import type { LoadedGameData } from './loadGameData';
import type { CombatStats } from './model';
import { emptyCharacterState, type CharacterState } from './types';
import { annotatePiecesFromItemDb } from './usable';
import { rankVaultOptions, type VaultRankRow } from './vault';

export interface CharacterScoring {
	spec: string;
	stats: CombatStats;
	resolved: ResolvedItem[];
	state: CharacterState;
}

/**
 * Why a character gets no gear plans: the gear model covers some specs only
 * (none for Druid, Monk, Warrior or Evoker yet), so say which one is missing.
 */
export function unmodelledSpecReason(
	character: Pick<ArmoryCharacterResponse, 'activeSpec' | 'characterClass'>
): string {
	if (!character.activeSpec) {
		return "Gear plans need the character's spec, and Battle.net didn't say which one is active.";
	}
	const spec = [character.activeSpec, character.characterClass].filter(Boolean).join(' ');
	return `Gear plans don't cover ${spec} yet.`;
}

/** Spec, stats and equipped gear in the model's terms; null for unmodelled specs. */
export function characterScoring(
	data: LoadedGameData,
	character: ArmoryCharacterResponse
): CharacterScoring | null {
	const { model, itemDb } = data;
	const loaded = resolveArmoryEquipment(itemDb, character, model.specKeys);
	const spec = loaded.matchedSpecKey;
	if (!spec) return null;
	const equipped = annotatePiecesFromItemDb(
		armoryToEquippedPieces(character, loaded.resolved),
		itemDb
	);
	const stats = hasCombatStats(loaded.stats) ? loaded.stats : sumEquippedCombatStats(equipped);
	return {
		spec,
		stats,
		resolved: loaded.resolved,
		state: { ...emptyCharacterState(spec), equipped, stats: { ...stats } }
	};
}

export interface CrestCurrency {
	id: number;
	name: string;
}

export function crestCurrencies(data: LoadedGameData): CrestCurrency[] {
	return (data.itemDb.crests?.currencies ?? []).map((c) => ({ id: c.id, name: c.name }));
}

export function crestPlan(
	data: LoadedGameData,
	scoring: CharacterScoring,
	balances: CrestBalances
): CrestPlanResult {
	return planCrestUpgrades(
		data.itemDb,
		data.model,
		scoring.stats,
		scoring.resolved,
		scoring.spec,
		balances
	);
}

export type VaultPlan =
	| { kind: 'ok'; rows: VaultRankRow[]; warnings: string[] }
	| { kind: 'error'; message: string };

/**
 * Rank the Great Vault choices in a `/mrdps export` paste. The export's own
 * stats and equipped gear are used, since they include bag swaps and buffs the
 * Armory can't see.
 */
export function vaultPlan(data: LoadedGameData, exportText: string, spec: string): VaultPlan {
	const parsed = parseAddonExport(exportText, { preferProfileKey: spec });
	if (!parsed.ok || !parsed.state) {
		return { kind: 'error', message: parsed.error ?? 'Could not read that export.' };
	}
	// Trust the export's spec only when the model knows it; an older add-on can
	// write a key the model no longer ships, and this page has no spec picker.
	const exportKey = parsed.state.profileKey;
	const state =
		exportKey && data.model.prebaked[exportKey]
			? parsed.state
			: { ...parsed.state, profileKey: spec };
	if (state.vault.length === 0) {
		return {
			kind: 'error',
			message:
				state.exportMeta?.vaultNote ||
				'No Great Vault items in this export. Open the vault in-game, then run /mrdps export again.'
		};
	}
	const result = rankVaultOptions(data.model, state, { itemDb: data.itemDb });
	// Keep the parser's notes on vault entries it skipped and on the format, so
	// a shorter vault list comes with a reason. Other notes don't apply here.
	const exportWarnings = parsed.warnings.filter(
		(w) => w === MISSING_VERSION_WARNING || /^Skipped \d+ Great Vault item/.test(w)
	);
	return {
		kind: 'ok',
		// rankVaultOptions already sorts by ΔDPS.
		rows: result.rows,
		warnings: [...exportWarnings, ...result.warnings]
	};
}
