/**
 * Tier set count for a Battle.net character. Needs tier sets installed
 * (loadGearingGameData does this).
 */
import { getMinTierSetPieces, getTierPieceInfo, getTierPieceMap } from './tier';

const TIER_SLOTS: [string, string][] = [
	['HEAD', 'head'],
	['SHOULDER', 'shoulders'],
	['CHEST', 'chest'],
	['HANDS', 'hands'],
	['LEGS', 'legs']
];

export interface TierSummary {
	count: number;
	/** Pieces needed for the set bonus. */
	needed: number;
	/** Tier slots without a current-season piece for this class. */
	missingSlots: string[];
}

export function tierSummary(
	characterClass: string | null,
	equipped: { slot: string; itemId: number }[]
): TierSummary | null {
	if (!characterClass || getTierPieceMap().size === 0) return null;
	const classToken = characterClass.toUpperCase().replace(/\s+/g, '');
	let count = 0;
	const missingSlots: string[] = [];
	for (const [slot, label] of TIER_SLOTS) {
		const piece = equipped.find((p) => p.slot === slot);
		const info = getTierPieceInfo(piece?.itemId);
		if (info && info.classToken === classToken) count++;
		else missingSlots.push(label);
	}
	return { count, needed: getMinTierSetPieces(), missingSlots };
}
