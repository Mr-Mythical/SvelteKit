/**
 * Unit tests for item DB resolve + crest helpers (fixture-backed, no network).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	findCrestBonus,
	loadItemDbFromJson,
	resolveItemStats,
	sumResolvedStats,
	type ItemDbJson
} from '../itemDb';
import {
	emptyCrestBalances,
	listCrestUpgradeCandidates,
	planCrestUpgrades,
	slotLabel
} from '../crests';
import { loadModelFromJson, type WebModelJson } from '../model';

function loadDb(): ItemDbJson {
	const path = resolve(process.cwd(), 'static/gearing/item-db-v1.json');
	return loadItemDbFromJson(JSON.parse(readFileSync(path, 'utf8')) as ItemDbJson);
}

describe('itemDb', () => {
	it('resolves a known Midnight weapon to positive combat stats', () => {
		const db = loadDb();
		const resolved = resolveItemStats(db, 273873, { itemLevel: 246 });
		expect(resolved.missing).toBe(false);
		expect(resolved.name).toContain('Sunfury');
		expect(resolved.stats.primary_stat).toBeGreaterThan(50);
		expect(resolved.stats.crit + resolved.stats.mastery).toBeGreaterThan(50);
	});

	it('clamps out-of-range item levels into the scale table', () => {
		const db = loadDb();
		const clamped = resolveItemStats(db, 273873, { itemLevel: 400 });
		expect(clamped.missing).toBe(false);
		expect(clamped.itemLevel).toBe(db.scale.ilevelMax);
		expect(clamped.stats.primary_stat).toBeGreaterThan(50);
	});

	it('scales stats up with item level', () => {
		const db = loadDb();
		const low = resolveItemStats(db, 273873, { itemLevel: 220 });
		const high = resolveItemStats(db, 273873, { itemLevel: 276 });
		expect(high.stats.primary_stat).toBeGreaterThan(low.stats.primary_stat);
	});

	it('maps crest bonus IDs to item levels', () => {
		const db = loadDb();
		const info = findCrestBonus(db, [12817, 999]);
		expect(info?.itemLevel).toBe(266);
		expect(info?.currencyId).toBe(3442);
	});

	it('resolves item level from published bonuses table before crest index', () => {
		const db = loadDb();
		const withBonuses: ItemDbJson = {
			...db,
			bonuses: {
				'900001': { itemLevel: 289 },
				'900002': { levelOffset: 0 }
			}
		};
		const resolved = resolveItemStats(withBonuses, 273873, { bonusIds: [900001] });
		expect(resolved.itemLevel).toBe(289);
		expect(resolved.stats.primary_stat).toBeGreaterThan(50);
	});

	it('applies offset-only bonuses to the crest level or the base level', () => {
		const db = loadDb();
		const withBonuses: ItemDbJson = { ...db, bonuses: { '900003': { levelOffset: 6 } } };
		// Crest bonus 12817 sets 266; the offset adds on top.
		expect(resolveItemStats(withBonuses, 273873, { bonusIds: [12817, 900003] }).itemLevel).toBe(
			272
		);
		// No absolute level: the offset applies to the item's own level.
		const base = db.items['273873']!.level;
		expect(resolveItemStats(withBonuses, 273873, { bonusIds: [900003] }).itemLevel).toBe(base + 6);
	});

	it('counts only the primary stat the spec uses on a Strength/Intellect shield', () => {
		const db = loadDb();
		// Shield 251150: Strength (alloc 5259) and Intellect (alloc 16132).
		const str = resolveItemStats(db, 251150, { itemLevel: 321, primaryStat: 'strength' });
		const int = resolveItemStats(db, 251150, { itemLevel: 321, primaryStat: 'intellect' });
		const agi = resolveItemStats(db, 251150, { itemLevel: 321, primaryStat: 'agility' });
		const unknown = resolveItemStats(db, 251150, { itemLevel: 321 });
		expect(str.stats.primary_stat).toBeGreaterThan(0);
		expect(int.stats.primary_stat).toBeGreaterThan(str.stats.primary_stat);
		expect(agi.stats.primary_stat).toBe(0);
		// Unknown spec: the largest single total, never the sum of all of them.
		expect(unknown.stats.primary_stat).toBe(int.stats.primary_stat);
		expect(str.stats.haste).toBe(int.stats.haste);
	});

	it('sums every mod that gives the wanted primary on an Agility/Intellect glaive', () => {
		const db = loadDb();
		// Glaive 268201: Agility/Intellect (5259) plus Intellect (25370).
		const agi = resolveItemStats(db, 268201, { itemLevel: 321, primaryStat: 'agility' });
		const int = resolveItemStats(db, 268201, { itemLevel: 321, primaryStat: 'intellect' });
		const str = resolveItemStats(db, 268201, { itemLevel: 321, primaryStat: 'strength' });
		expect(agi.stats.primary_stat).toBeGreaterThan(0);
		expect(int.stats.primary_stat).toBeGreaterThan(agi.stats.primary_stat * 4);
		expect(str.stats.primary_stat).toBe(0);
	});

	it('uses the weapon rating multiplier for ranged weapons', () => {
		const db = loadDb();
		const idx = 300 - db.scale.ilevelMin;
		const weaponMult = [...db.scale.crMult.weapon];
		const armorMult = [...db.scale.crMult.armor];
		weaponMult[idx] = 2;
		armorMult[idx] = 1;
		const bow = {
			name: 'Test Bow',
			quality: 4,
			level: 300,
			inv: 15,
			equipLoc: 'INVTYPE_RANGED',
			itemClass: 2,
			itemSubclass: 2,
			stats: [[32, 4000]] as [number, number][]
		};
		const synthetic: ItemDbJson = {
			...db,
			items: { ...db.items, '999001': bow, '999002': { ...bow, inv: 26 } },
			scale: { ...db.scale, crMult: { ...db.scale.crMult, weapon: weaponMult, armor: armorMult } }
		};
		const plain: ItemDbJson = {
			...synthetic,
			scale: { ...synthetic.scale, crMult: { ...synthetic.scale.crMult, weapon: armorMult } }
		};
		for (const id of [999001, 999002]) {
			const doubled = resolveItemStats(synthetic, id, { itemLevel: 300 }).stats.crit;
			const single = resolveItemStats(plain, id, { itemLevel: 300 }).stats.crit;
			expect(single).toBeGreaterThan(0);
			expect(doubled).toBeCloseTo(single * 2, -1);
		}
	});

	it('sums equipment while skipping trinkets', () => {
		const db = loadDb();
		const a = resolveItemStats(db, 273873, { itemLevel: 246 });
		const trinket = {
			...a,
			equipLoc: 'INVTYPE_TRINKET',
			stats: { ...a.stats, primary_stat: 9999 }
		};
		const total = sumResolvedStats([a, trinket], true);
		expect(total.primary_stat).toBe(a.stats.primary_stat);
	});
});

describe('crests', () => {
	it('lists a next-rank upgrade when a crest bonus is present', () => {
		const db = loadDb();
		const modelPath = resolve(process.cwd(), 'static/gearing/model-v6.json');
		const model = loadModelFromJson(JSON.parse(readFileSync(modelPath, 'utf8')) as WebModelJson);
		const specKey = model.specKeys.find((k) => k.endsWith('_Mage_Frost'))!;

		const piece = resolveItemStats(db, 273873, {
			itemLevel: 266,
			bonusIds: [12817]
		});
		const base = sumResolvedStats([piece]);
		const candidates = listCrestUpgradeCandidates(db, model, base, [piece], specKey);
		expect(candidates.length).toBeGreaterThan(0);
		expect(candidates[0]!.toLevel).toBe(269);
		expect(candidates[0]!.currencyId).toBe(3442);
		expect(emptyCrestBalances(db)[3442]).toBe(0);
		expect(slotLabel('INVTYPE_2HWEAPON')).toBe('Weapon');
	});

	it('upgrades the right copy when two copies of one item are worn', () => {
		const db = loadDb();
		const modelPath = resolve(process.cwd(), 'static/gearing/model-v6.json');
		const model = loadModelFromJson(JSON.parse(readFileSync(modelPath, 'utf8')) as WebModelJson);
		const specKey = model.specKeys.find((k) => k.endsWith('_Death_Knight_Frost'))!;
		// A Strength poleaxe for a Strength spec, so the upgrade clearly adds DPS.
		// Two copies on the same track: the first maxed out, the second at rank 1.
		const track = db.crests.tracks['971']!;
		const maxed = track.ranks[String(track.maxLevel)]!;
		const first = resolveItemStats(db, 273873, {
			itemLevel: maxed.itemLevel,
			bonusIds: [maxed.bonusId]
		});
		const second = resolveItemStats(db, 273873, { itemLevel: 266, bonusIds: [12817] });
		const base = sumResolvedStats([first, second]);
		const candidates = listCrestUpgradeCandidates(db, model, base, [first, second], specKey);
		expect(candidates.map((c) => c.equippedIndex)).toEqual([1]);
		const plan = planCrestUpgrades(db, model, base, [first, second], specKey, { 3442: 20 });
		expect(plan.steps).toHaveLength(1);
		expect(plan.steps[0]!.equippedIndex).toBe(1);
		expect(plan.steps[0]!.fromLevel).toBe(266);
	});

	it('explains plainly when nothing worn is on an upgrade track', () => {
		const db = loadDb();
		const modelPath = resolve(process.cwd(), 'static/gearing/model-v6.json');
		const model = loadModelFromJson(JSON.parse(readFileSync(modelPath, 'utf8')) as WebModelJson);
		const specKey = model.specKeys.find((k) => k.endsWith('_Mage_Frost'))!;
		const piece = resolveItemStats(db, 273873, { itemLevel: 266 });
		const plan = planCrestUpgrades(db, model, piece.stats, [piece], specKey, {});
		expect(plan.warnings).toEqual([
			'None of your equipped gear is on an upgrade track, so there is nothing to spend crests on.'
		]);
	});

	it('labels ranged weapon slots', () => {
		expect(slotLabel('INVTYPE_RANGED')).toBe('Ranged');
		expect(slotLabel('INVTYPE_RANGEDRIGHT')).toBe('Ranged');
	});
});
