import { describe, expect, it } from 'vitest';
import {
	characterPath,
	currentRaidSummaries,
	dungeonRows,
	findGearFixes,
	nextMilestone
} from '../characterProfile';
import { scoreFormula } from '../keystoneCalculations';

describe('nextMilestone', () => {
	it('rounds up to the next hundred', () => {
		expect(nextMilestone(2841)).toBe(2900);
		expect(nextMilestone(2900)).toBe(3000);
	});

	it('starts at 500', () => {
		expect(nextMilestone(0)).toBe(500);
		expect(nextMilestone(320)).toBe(500);
	});
});

describe('dungeonRows', () => {
	it('lists every season dungeon with the next key to time', () => {
		const rows = dungeonRows([
			{
				dungeon: 'Altar of Fangs',
				mythic_level: 12,
				num_keystone_upgrades: 1,
				score: scoreFormula(12, 1)
			},
			{ dungeon: 'Murder Row', mythic_level: 14, num_keystone_upgrades: 0, score: 300 }
		]);
		expect(rows).toHaveLength(8);

		const altar = rows.find((r) => r.dungeon === 'Altar of Fangs')!;
		expect(altar.nextLevel).toBe(13);
		expect(altar.nextGain).toBe(scoreFormula(13, 1) - scoreFormula(12, 1));

		// Over time: time the same level first.
		const murder = rows.find((r) => r.dungeon === 'Murder Row')!;
		expect(murder.nextLevel).toBe(14);
		expect(murder.nextGain).toBeCloseTo(scoreFormula(14, 1) - 300, 1);

		const empty = rows.find((r) => r.dungeon === 'Voidscar Arena')!;
		expect(empty.level).toBe(0);
		expect(empty.nextLevel).toBe(2);
		expect(empty.nextGain).toBe(scoreFormula(2, 1));
	});
});

describe('findGearFixes', () => {
	it('flags missing enchants on enchantable slots and empty sockets', () => {
		const fixes = findGearFixes([
			{ slot: 'FEET', name: 'Boots', itemLevel: 280, enchanted: false },
			{ slot: 'WRIST', name: 'Bracers', itemLevel: 280, enchanted: false },
			{
				slot: 'NECK',
				name: 'Amulet',
				itemLevel: 280,
				enchanted: false,
				sockets: { total: 2, filled: 1 }
			},
			{ slot: 'CHEST', name: 'Robe', itemLevel: 280, enchanted: true }
		]);
		expect(fixes).toEqual([
			{
				slot: 'FEET',
				slotLabel: 'Feet',
				itemName: 'Boots',
				issue: 'missing_enchant',
				count: 1
			},
			{
				slot: 'NECK',
				slotLabel: 'Neck',
				itemName: 'Amulet',
				issue: 'empty_sockets',
				count: 1
			}
		]);
	});

	it('skips shields and off-hand frills, and pieces without enchant data', () => {
		expect(
			findGearFixes([
				{
					slot: 'OFF_HAND',
					name: 'Shield',
					itemLevel: 280,
					inventoryType: 'SHIELD',
					enchanted: false
				},
				{ slot: 'HEAD', name: 'Helm', itemLevel: 280 }
			])
		).toEqual([]);
	});
});

describe('characterPath', () => {
	it('builds a lowercase, encoded path', () => {
		expect(characterPath('EU', "Kel'Thuzad", 'Thrall')).toBe('/character/eu/kelthuzad/thrall');
		expect(characterPath('us', 'Area 52', 'Ålvä')).toBe(
			`/character/us/area-52/${encodeURIComponent('ålvä')}`
		);
	});
});

describe('currentRaidSummaries', () => {
	const raids = [
		{
			name: 'The Venomous Abyss',
			modes: [
				{
					difficulty: 'HEROIC',
					completed: 1,
					total: 2,
					encounters: [
						{ name: 'Queen Ansurek', kills: 2 },
						{ name: 'The Last Boss', kills: 0 }
					]
				},
				{
					difficulty: 'NORMAL',
					completed: 2,
					total: 2,
					encounters: [
						{ name: 'Queen Ansurek', kills: 5 },
						{ name: 'The Last Boss', kills: 1 }
					]
				}
			]
		},
		{ name: 'Old Raid', modes: [] }
	];

	it('keeps current raids, orders difficulties and reports the best one', () => {
		const [summary, ...rest] = currentRaidSummaries(
			raids,
			['The Venomous Abyss'],
			[{ name: 'Queen Ansurek', slug: 'queen-ansurek' }]
		);
		expect(rest).toEqual([]);
		expect(summary.modes.map((m) => m.difficulty)).toEqual(['NORMAL', 'HEROIC']);
		expect(summary.best).toBe('1/2 H');
		expect(summary.bosses).toEqual([
			{ name: 'Queen Ansurek', slug: 'queen-ansurek', kills: { HEROIC: 2, NORMAL: 5 } },
			{ name: 'The Last Boss', slug: null, kills: { NORMAL: 1 } }
		]);
	});

	it('returns nothing without raid data', () => {
		expect(currentRaidSummaries(null, ['The Venomous Abyss'], [])).toEqual([]);
	});
});
