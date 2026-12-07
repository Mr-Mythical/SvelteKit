/**
 * Blizzard specialization ids → class and spec names, as Blizzard's Mythic+
 * leaderboards report a member's spec only by id. Unknown ids (a spec added
 * after this list) map to null and the character is stored without a spec.
 */
export interface SpecInfo {
	className: string;
	specName: string;
}

const SPECS: Record<number, SpecInfo> = {
	62: { className: 'Mage', specName: 'Arcane' },
	63: { className: 'Mage', specName: 'Fire' },
	64: { className: 'Mage', specName: 'Frost' },
	65: { className: 'Paladin', specName: 'Holy' },
	66: { className: 'Paladin', specName: 'Protection' },
	70: { className: 'Paladin', specName: 'Retribution' },
	71: { className: 'Warrior', specName: 'Arms' },
	72: { className: 'Warrior', specName: 'Fury' },
	73: { className: 'Warrior', specName: 'Protection' },
	102: { className: 'Druid', specName: 'Balance' },
	103: { className: 'Druid', specName: 'Feral' },
	104: { className: 'Druid', specName: 'Guardian' },
	105: { className: 'Druid', specName: 'Restoration' },
	250: { className: 'Death Knight', specName: 'Blood' },
	251: { className: 'Death Knight', specName: 'Frost' },
	252: { className: 'Death Knight', specName: 'Unholy' },
	253: { className: 'Hunter', specName: 'Beast Mastery' },
	254: { className: 'Hunter', specName: 'Marksmanship' },
	255: { className: 'Hunter', specName: 'Survival' },
	256: { className: 'Priest', specName: 'Discipline' },
	257: { className: 'Priest', specName: 'Holy' },
	258: { className: 'Priest', specName: 'Shadow' },
	259: { className: 'Rogue', specName: 'Assassination' },
	260: { className: 'Rogue', specName: 'Outlaw' },
	261: { className: 'Rogue', specName: 'Subtlety' },
	262: { className: 'Shaman', specName: 'Elemental' },
	263: { className: 'Shaman', specName: 'Enhancement' },
	264: { className: 'Shaman', specName: 'Restoration' },
	265: { className: 'Warlock', specName: 'Affliction' },
	266: { className: 'Warlock', specName: 'Demonology' },
	267: { className: 'Warlock', specName: 'Destruction' },
	268: { className: 'Monk', specName: 'Brewmaster' },
	269: { className: 'Monk', specName: 'Windwalker' },
	270: { className: 'Monk', specName: 'Mistweaver' },
	577: { className: 'Demon Hunter', specName: 'Havoc' },
	581: { className: 'Demon Hunter', specName: 'Vengeance' },
	1480: { className: 'Demon Hunter', specName: 'Devourer' },
	1467: { className: 'Evoker', specName: 'Devastation' },
	1468: { className: 'Evoker', specName: 'Preservation' },
	1473: { className: 'Evoker', specName: 'Augmentation' }
};

export function specById(id: number | null | undefined): SpecInfo | null {
	return id == null ? null : (SPECS[id] ?? null);
}

export type SpecRole = 'tank' | 'healer' | 'dps';

const TANKS = new Set([66, 73, 104, 250, 268, 581]);
const HEALERS = new Set([65, 105, 256, 257, 264, 270, 1468]);

/** Group role of a spec; null for an unknown id. */
export function specRole(id: number | null | undefined): SpecRole | null {
	if (id == null || !SPECS[id]) return null;
	return TANKS.has(id) ? 'tank' : HEALERS.has(id) ? 'healer' : 'dps';
}

/** Blizzard playable class ids → class names (guild rosters give only the id). */
const CLASSES: Record<number, string> = {
	1: 'Warrior',
	2: 'Paladin',
	3: 'Hunter',
	4: 'Rogue',
	5: 'Priest',
	6: 'Death Knight',
	7: 'Shaman',
	8: 'Mage',
	9: 'Warlock',
	10: 'Monk',
	11: 'Druid',
	12: 'Demon Hunter',
	13: 'Evoker'
};

export function classById(id: number | null | undefined): string | null {
	return id == null ? null : (CLASSES[id] ?? null);
}
