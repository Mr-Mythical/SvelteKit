/**
 * Great Vault ranking from addon export pieces (one pick vs what is worn).
 * Mirrors VaultAdvisor scoring: best ΔDPS among scorable (non-trinket) options.
 * Weapons are scored as a main-hand + off-hand pair, the same way the season
 * ranking does, because a vault weapon can change what the other hand holds.
 */

import { applyDelta, compareItemDelta, emptyStats, type LoadedModel } from './model';
import { ensurePieceCombatStats, hasCombatStats, scoringPaperDoll } from './gearStats';
import {
	getWeaponLoadoutForSpec,
	is2HEquipLoc,
	isRangedEquipLoc,
	isTrinketEquipLoc,
	SLOT_ID_LABELS,
	slotsForEquipLoc
} from './slots';
import type { CharacterState, GearPiece } from './types';
import type { ItemDbJson } from './itemDb';
import { annotatePieceFromItemDb, slotCanUseCandidate } from './usable';
import { applyPairedWeaponCandidateScoring } from './weaponRank';

export type VaultRankRow = {
	piece: GearPiece;
	slotId: number;
	slotLabel: string;
	equipped: GearPiece | null;
	baseDps: number;
	candidateDps: number;
	delta: number;
	/**
	 * @deprecated Never set: vault items that cannot be scored are counted in
	 * `warnings` instead. Kept only until the planner's display branch for it is
	 * removed.
	 */
	skipped?: string;
};

export type VaultRankResult = {
	rows: VaultRankRow[];
	trinketCount: number;
	warnings: string[];
	emptyReason?: string;
};

/** Why a vault piece got no row. Each reason gets its own plain warning. */
type VaultSkipReason =
	/** The export gives no equipment slot for it. */
	| 'noSlot'
	/** The vault piece itself has no stat data. */
	| 'noStats'
	/** Wrong armor / weapon type or primary stat for this class and spec. */
	| 'unusable'
	/** What is worn in that slot has no stat data, so any piece would look free. */
	| 'unknownWorn'
	/** A weapon that cannot be worn with the current weapons (off-hand under a two-hander). */
	| 'noWeaponPair';

type VaultScore = { row: VaultRankRow } | { skip: VaultSkipReason };

/** When a piece fails in several slots, report the reason the player can act on first. */
const SKIP_PRIORITY: readonly VaultSkipReason[] = ['unknownWorn', 'noWeaponPair', 'unusable'];

function equippedForSlot(state: CharacterState, slotId: number): GearPiece | null {
	return state.equipped.find((p) => p.slotId === slotId) ?? null;
}

/** Worn piece that has a real item but no ratings (an unscorable comparison). */
function wornWithoutStats(piece: GearPiece | null | undefined): boolean {
	return Boolean(piece?.link) && !hasCombatStats(piece!.stats);
}

function makeRow(
	piece: GearPiece,
	slotId: number,
	equipped: GearPiece | null,
	baseDps: number,
	candidateDps: number
): VaultRankRow {
	return {
		piece,
		slotId,
		slotLabel: SLOT_ID_LABELS[slotId] ?? String(slotId),
		equipped,
		baseDps,
		candidateDps,
		delta: candidateDps - baseDps
	};
}

/** Score a vault weapon in slot 16 or 17 as a main-hand + off-hand pair. */
function scoreWeaponSlot(
	piece: GearPiece,
	slotId: 16 | 17,
	state: CharacterState,
	model: LoadedModel,
	profileKey: string
): VaultScore {
	const loadout = getWeaponLoadoutForSpec(profileKey);
	const is2H = is2HEquipLoc(piece.equipLoc);
	// Bows, guns and crossbows take both hands like a two-hander. The pairing
	// code below only knows melee two-handers and would treat a ranged weapon
	// as a one-hander, which a hunter (no off-hand) could then never score.
	// slotCanUseCandidate has already checked that this spec can use it.
	const isRanged = slotId === 16 && isRangedEquipLoc(piece.equipLoc);
	const fillsBothHands = (slotId === 16 && is2H) || isRanged;
	if (slotId === 16 && is2H && !loadout.twoHanded) return { skip: 'unusable' };
	if (!fillsBothHands && !loadout.dualWield) return { skip: 'unusable' };

	const eqMh = equippedForSlot(state, 16);
	const eqOh = equippedForSlot(state, 17);
	// The off-hand comes off too, unless the worn main hand already takes both
	// hands (then any worn off-hand is a Titan's Grip two-hander that stays).
	const dropsOffHand =
		fillsBothHands && !is2HEquipLoc(eqMh?.equipLoc) && !isRangedEquipLoc(eqMh?.equipLoc);
	// A two-handed pick replaces both hands, so both worn weapons need ratings.
	if (fillsBothHands) {
		if (wornWithoutStats(eqMh)) return { skip: 'unknownWorn' };
		if (dropsOffHand && wornWithoutStats(eqOh)) return { skip: 'unknownWorn' };
	} else if (wornWithoutStats(slotId === 16 ? eqMh : eqOh)) {
		return { skip: 'unknownWorn' };
	}

	// A ranged weapon, or a two-hander with no main hand worn, just swaps out
	// what both hands hold now.
	if (isRanged || (fillsBothHands && !eqMh?.link)) {
		const removed = applyDelta(emptyStats(), eqMh?.link ? eqMh.stats : {}, 1);
		const worn = dropsOffHand && eqOh?.link ? applyDelta(removed, eqOh.stats, 1) : removed;
		const cmp = compareItemDelta(model, state.stats, worn, piece.stats, profileKey);
		return {
			row: makeRow(piece, slotId, eqMh?.link ? eqMh : null, cmp.baseDps, cmp.candidateDps)
		};
	}

	// Only this one piece is a candidate: the vault gives a single pick, so it
	// can only pair with what is already worn (or an empty off-hand).
	const scores = applyPairedWeaponCandidateScoring(model, state, new Map([[slotId, [piece]]]));
	const score = scores.get(`${slotId}:${piece.key || piece.link || piece.itemId}`);
	if (!score) return { skip: 'noWeaponPair' };
	return {
		row: makeRow(piece, slotId, slotId === 16 ? eqMh : eqOh, score.baseDps, score.candidateDps)
	};
}

function scoreArmorSlot(
	piece: GearPiece,
	slotId: number,
	state: CharacterState,
	model: LoadedModel,
	profileKey: string
): VaultScore {
	const equipped = equippedForSlot(state, slotId);
	// A worn piece with unknown ratings would make any vault piece look like a
	// free upgrade. An empty slot is fine: the paper doll has nothing from it.
	if (wornWithoutStats(equipped)) return { skip: 'unknownWorn' };
	const cmp = compareItemDelta(model, state.stats, equipped?.stats ?? {}, piece.stats, profileKey);
	return { row: makeRow(piece, slotId, equipped, cmp.baseDps, cmp.candidateDps) };
}

function bestSlotForVaultPiece(
	piece: GearPiece,
	state: CharacterState,
	model: LoadedModel,
	profileKey: string
): VaultScore {
	const slots = slotsForEquipLoc(piece.equipLoc);
	if (!slots.length) return { skip: 'noSlot' };
	if (!hasCombatStats(piece.stats)) return { skip: 'noStats' };

	let best: VaultRankRow | null = null;
	const reasons = new Set<VaultSkipReason>();
	for (const slotId of slots) {
		if (!slotCanUseCandidate(slotId, piece, profileKey)) {
			reasons.add('unusable');
			continue;
		}
		const scored =
			slotId === 16 || slotId === 17
				? scoreWeaponSlot(piece, slotId, state, model, profileKey)
				: scoreArmorSlot(piece, slotId, state, model, profileKey);
		if ('skip' in scored) {
			reasons.add(scored.skip);
			continue;
		}
		if (!best || scored.row.delta > best.delta) best = scored.row;
	}
	if (best) return { row: best };
	return { skip: SKIP_PRIORITY.find((r) => reasons.has(r)) ?? 'unusable' };
}

/** "1 Great Vault item" / "2 Great Vault items". */
function vaultCount(count: number, noun: 'item' | 'weapon' | 'trinket'): string {
	return `${count} Great Vault ${noun}${count === 1 ? '' : 's'}`;
}

function skipWarning(reason: VaultSkipReason, count: number): string {
	switch (reason) {
		case 'noSlot':
			return `Skipped ${vaultCount(count, 'item')} with no known equipment slot.`;
		case 'noStats':
			return `Skipped ${vaultCount(count, 'item')} with no stat data to score.`;
		case 'unusable':
			return `Skipped ${vaultCount(count, 'item')} that your class and spec can't use.`;
		case 'unknownWorn':
			return `Skipped ${vaultCount(count, 'item')}: the gear you wear in that slot has no stat data to compare against.`;
		case 'noWeaponPair':
			return `Skipped ${vaultCount(count, 'weapon')} that can't be used with the weapons you wear (for example an off-hand while you hold a two-hander).`;
	}
}

export function rankVaultOptions(
	model: LoadedModel,
	state: CharacterState,
	opts?: { itemDb?: ItemDbJson }
): VaultRankResult {
	const warnings: string[] = [];
	const profileKey = state.profileKey;

	if (!state.vault.length) {
		return {
			rows: [],
			trinketCount: 0,
			warnings,
			emptyReason:
				state.exportMeta?.vaultNote ||
				'No Great Vault options in this export. Open the vault in-game, then run /mrdps export again.'
		};
	}

	if (!profileKey || !model.prebaked[profileKey]) {
		return {
			rows: [],
			trinketCount: 0,
			warnings: ['Pick your spec before ranking Great Vault items.'],
			emptyReason: 'No spec picked.'
		};
	}

	// Fill in missing ratings on worn pieces from the Item DB (same as season
	// ranking, with this spec's primary stat), and type info so weapon pairing
	// can check what is worn.
	const itemDb = opts?.itemDb;
	const equipped = state.equipped.map((p) =>
		ensurePieceCombatStats(annotatePieceFromItemDb(p, itemDb), itemDb, profileKey)
	);
	const scoringState: CharacterState = {
		...state,
		equipped,
		stats: scoringPaperDoll(equipped, state.stats)
	};

	const rows: VaultRankRow[] = [];
	let trinketCount = 0;
	const skipped = new Map<VaultSkipReason, number>();

	for (const raw of state.vault) {
		if (isTrinketEquipLoc(raw.equipLoc)) {
			trinketCount += 1;
			continue;
		}
		const piece = ensurePieceCombatStats(annotatePieceFromItemDb(raw, itemDb), itemDb, profileKey);
		const scored = bestSlotForVaultPiece(piece, scoringState, model, profileKey);
		if ('skip' in scored) {
			skipped.set(scored.skip, (skipped.get(scored.skip) ?? 0) + 1);
			continue;
		}
		rows.push(scored.row);
	}

	rows.sort((a, b) => b.delta - a.delta);

	if (trinketCount > 0) {
		warnings.push(
			`${vaultCount(trinketCount, 'trinket')} skipped: gear plans don't score trinkets.`
		);
	}
	for (const [reason, count] of skipped) {
		warnings.push(skipWarning(reason, count));
	}

	if (rows.length === 0) {
		return {
			rows,
			trinketCount,
			warnings,
			emptyReason:
				trinketCount > 0
					? "The Great Vault only offers trinkets this week, and gear plans don't score trinkets."
					: 'None of the Great Vault items in this export could be scored.'
		};
	}

	return { rows, trinketCount, warnings };
}
