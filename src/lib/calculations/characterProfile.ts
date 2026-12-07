/**
 * Pure helpers for the character profile page: the next score milestone, the
 * next step in each dungeon, and gear that is missing enchants or gems.
 */
import { dungeons } from '$lib/types/dungeons';
import { KEYSTONE_SCORING, scoreFormula } from './keystoneCalculations';
import type { BestRun } from './goalPlan';

/** Milestones are every 100 score, starting at 500. */
export function nextMilestone(score: number): number {
	return Math.max(500, (Math.floor(score / 100) + 1) * 100);
}

export interface DungeonRow {
	dungeon: string;
	shortName: string;
	/** Best level (0 = no run this season). */
	level: number;
	/** 0 = over time, 1-3 = timed with that many chests. */
	upgrades: number;
	score: number;
	/** The next key worth running here: time this level for `nextGain` score. */
	nextLevel: number | null;
	nextGain: number;
}

function round1(n: number): number {
	return Math.round(n * 10) / 10;
}

/**
 * One row per season dungeon, in the season's dungeon order. The next level is
 * the lowest key that beats the current best when timed.
 */
export function dungeonRows(runs: BestRun[]): DungeonRow[] {
	return dungeons.map((d) => {
		const run = runs.find((r) => r.dungeon === d.value);
		const level = run?.mythic_level ?? 0;
		const upgrades = run?.num_keystone_upgrades ?? 0;
		const score = run?.score ?? 0;
		const timed = level > 0 && upgrades >= 1;
		let next = timed ? level + 1 : Math.max(level, KEYSTONE_SCORING.MIN_TIMED_LEVEL);
		while (next <= KEYSTONE_SCORING.MAX_LEVEL_SEARCH && scoreFormula(next, 1) <= score) next++;
		const nextLevel = next <= KEYSTONE_SCORING.MAX_LEVEL_SEARCH ? next : null;
		return {
			dungeon: d.value,
			shortName: d.short_name,
			level,
			upgrades,
			score: round1(score),
			nextLevel,
			nextGain: nextLevel === null ? 0 : round1(scoreFormula(nextLevel, 1) - score)
		};
	});
}

/** Equipped piece fields the gear check needs (Battle.net equipment). */
export interface GearCheckPiece {
	slot: string;
	name: string;
	itemLevel: number;
	inventoryType?: string;
	enchanted?: boolean;
	sockets?: { total: number; filled: number };
}

export interface GearFix {
	slot: string;
	slotLabel: string;
	itemName: string;
	issue: 'missing_enchant' | 'empty_sockets';
	/** Empty sockets on the piece, for `empty_sockets`. */
	count: number;
}

/**
 * Enchantable slots in Midnight, matching the Gear Check addon
 * (ConfigData.ENCHANTABLE_SLOTS: head, shoulder, chest, legs, feet, rings, weapons).
 */
const ENCHANTABLE_SLOTS = new Set([
	'HEAD',
	'SHOULDER',
	'CHEST',
	'LEGS',
	'FEET',
	'FINGER_1',
	'FINGER_2',
	'MAIN_HAND',
	'OFF_HAND'
]);

/** Off-hand items that can't take a weapon enchant (shields, held-in-off-hand). */
const NON_WEAPON_OFF_HAND = new Set(['SHIELD', 'HOLDABLE']);

export const SLOT_LABELS: Record<string, string> = {
	HEAD: 'Head',
	NECK: 'Neck',
	SHOULDER: 'Shoulders',
	BACK: 'Back',
	CHEST: 'Chest',
	WRIST: 'Wrists',
	HANDS: 'Hands',
	WAIST: 'Waist',
	LEGS: 'Legs',
	FEET: 'Feet',
	FINGER_1: 'Ring 1',
	FINGER_2: 'Ring 2',
	TRINKET_1: 'Trinket 1',
	TRINKET_2: 'Trinket 2',
	MAIN_HAND: 'Main hand',
	OFF_HAND: 'Off hand'
};

/**
 * Missing enchants and empty gem sockets. Pieces without enchant or socket
 * data (older stored copies) are skipped rather than reported.
 */
export function findGearFixes(pieces: GearCheckPiece[]): GearFix[] {
	const fixes: GearFix[] = [];
	for (const piece of pieces) {
		const slotLabel = SLOT_LABELS[piece.slot] ?? piece.slot;
		const enchantable =
			ENCHANTABLE_SLOTS.has(piece.slot) &&
			!(piece.slot === 'OFF_HAND' && NON_WEAPON_OFF_HAND.has(piece.inventoryType ?? ''));
		if (enchantable && piece.enchanted === false) {
			fixes.push({
				slot: piece.slot,
				slotLabel,
				itemName: piece.name,
				issue: 'missing_enchant',
				count: 1
			});
		}
		const empty = piece.sockets ? piece.sockets.total - piece.sockets.filled : 0;
		if (empty > 0) {
			fixes.push({
				slot: piece.slot,
				slotLabel,
				itemName: piece.name,
				issue: 'empty_sockets',
				count: empty
			});
		}
	}
	return fixes;
}

/** Profile URL path for a character; parts are lowercased and encoded. */
export function characterPath(region: string, realm: string, name: string): string {
	const slug = realm.trim().toLowerCase().replace(/\s+/g, '-').replace(/'/g, '');
	return `/character/${encodeURIComponent(region.toLowerCase())}/${encodeURIComponent(slug)}/${encodeURIComponent(name.trim().toLowerCase())}`;
}
