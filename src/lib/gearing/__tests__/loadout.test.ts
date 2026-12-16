import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	buildComboCountParts,
	buildLoadoutSearchPlan,
	countLoadoutCombinations,
	countValidLoadoutLeaves,
	estimateLoadoutComboCount,
	plainGearPiece,
	searchBestBagLoadout
} from '../loadout';
import {
	compareItemDelta,
	createSpecPredictor,
	loadModelFromJson,
	type LoadedModel,
	type WebModelJson
} from '../model';
import { loadItemDbFromJson, resolveItemStats, type ItemDbJson } from '../itemDb';
import { rankVaultOptions } from '../vault';
import type { CharacterState, GearPiece } from '../types';

const here = dirname(fileURLToPath(import.meta.url));
const modelPath = join(here, '../../../../static/gearing/model-v6.json');

function loadModel() {
	const raw = JSON.parse(readFileSync(modelPath, 'utf8')) as WebModelJson;
	return loadModelFromJson(raw);
}

const FROST_MAGE = 'MID2_Mage_Frost';

/** Fail loudly if the shipped model renames specs, instead of testing a random one. */
function frostMageKey(model: LoadedModel): string {
	expect(model.specKeys).toContain(FROST_MAGE);
	return FROST_MAGE;
}

let nextItemId = 9000;

/** A piece whose ratings all scale with `power` (more power is always better). */
function gear(
	key: string,
	equipLoc: string,
	power: number,
	extra: Partial<GearPiece> = {}
): GearPiece {
	const source = key.startsWith('vault:') ? 'vault' : extra.slotId != null ? 'equipped' : 'bag';
	return {
		key,
		link: `item:${nextItemId}`,
		itemId: nextItemId++,
		name: `Test ${key}`,
		equipLoc,
		source,
		stats: {
			primary_stat: power,
			crit: Math.round(power / 5),
			haste: Math.round(power / 5),
			mastery: Math.round(power / 5),
			versatility: Math.round(power / 5)
		},
		...extra
	};
}

function stateWith(
	profileKey: string,
	equipped: GearPiece[],
	bags: GearPiece[],
	vault: GearPiece[] = []
): CharacterState {
	return {
		profileKey,
		stats: { primary_stat: 2000, crit: 800, haste: 700, mastery: 900, versatility: 500 },
		equipped,
		bags,
		vault,
		exportMeta: { schemaVersion: 1 }
	};
}

function sampleState(profileKey: string): CharacterState {
	return {
		profileKey,
		stats: {
			primary_stat: 2000,
			crit: 800,
			haste: 700,
			mastery: 900,
			versatility: 500
		},
		equipped: [
			{
				key: 'eq:1',
				link: 'item:100',
				itemId: 100,
				name: 'Old Helm',
				slotId: 1,
				equipLoc: 'INVTYPE_HEAD',
				source: 'equipped',
				stats: { primary_stat: 100, crit: 20, haste: 20, mastery: 20, versatility: 20 }
			},
			{
				key: 'eq:16',
				link: 'item:116',
				itemId: 116,
				name: 'Staff',
				slotId: 16,
				equipLoc: 'INVTYPE_2HWEAPON',
				source: 'equipped',
				stats: { primary_stat: 300, crit: 40, haste: 40, mastery: 40, versatility: 40 }
			}
		],
		bags: [
			{
				key: 'bag:1',
				link: 'item:200',
				itemId: 200,
				name: 'Better Helm',
				equipLoc: 'INVTYPE_HEAD',
				source: 'bag',
				stats: { primary_stat: 180, crit: 40, haste: 40, mastery: 40, versatility: 40 }
			}
		],
		vault: [
			{
				key: 'vault:1',
				link: 'item:300',
				itemId: 300,
				name: 'Vault Helm',
				equipLoc: 'INVTYPE_HEAD',
				source: 'vault',
				stats: { primary_stat: 200, crit: 50, haste: 50, mastery: 50, versatility: 50 }
			},
			{
				key: 'vault:trinket',
				link: 'item:301',
				itemId: 301,
				name: 'Vault Trinket',
				equipLoc: 'INVTYPE_TRINKET',
				source: 'vault',
				stats: { primary_stat: 0, crit: 0, haste: 0, mastery: 0, versatility: 0 }
			}
		],
		exportMeta: { schemaVersion: 1 }
	};
}

describe('searchBestBagLoadout', () => {
	it('picks the higher-stat helm from bags', () => {
		const model = loadModel();
		const profileKey = frostMageKey(model);
		const result = searchBestBagLoadout(model, sampleState(profileKey));
		expect(result.combinationsChecked).toBeGreaterThan(0);
		const helm = result.slotRows.find((r) => r.slotId === 1);
		expect(helm?.isUpgrade).toBe(true);
		expect(helm?.chosen?.key).toBe('bag:1');
		expect(result.delta).toBeGreaterThan(0);
	});

	it('combo estimate matches plan total and is not below checked leaves', () => {
		const model = loadModel();
		const profileKey = frostMageKey(model);
		const state = sampleState(profileKey);
		const estimate = estimateLoadoutComboCount(state);
		const plan = buildLoadoutSearchPlan(model, state);
		expect(plan).toMatchObject({ ok: true });
		if (!('ok' in plan) || plan.ok !== true) return;
		expect(estimate).toBe(plan.total);
		const result = searchBestBagLoadout(model, state);
		expect(estimate).toBe(result.combinationsChecked);
	});

	it('formula/DP count matches combinationsChecked and DFS leaves', () => {
		const model = loadModel();
		const profileKey = frostMageKey(model);
		const state = sampleState(profileKey);
		const parts = buildComboCountParts(state);
		expect(parts).not.toBeNull();
		if (!parts) return;
		const counted = countLoadoutCombinations(
			parts.slotCandidates,
			parts.weaponPairs,
			parts.tierRules
		);
		const leaves = countValidLoadoutLeaves(
			parts.slotCandidates,
			parts.weaponPairs,
			parts.tierRules
		);
		expect(counted).toBe(leaves);
		const result = searchBestBagLoadout(model, state);
		expect(counted).toBe(result.combinationsChecked);
		const plan = buildLoadoutSearchPlan(model, state, { comboTotalHint: counted });
		expect(plan).toMatchObject({ ok: true });
		if (!('ok' in plan) || plan.ok !== true) return;
		expect(plan.total).toBe(counted);
	});

	it('search plan stays structured-cloneable when equipped stats are Proxies', () => {
		const model = loadModel();
		const profileKey = frostMageKey(model);
		const state = sampleState(profileKey);
		// Simulate Svelte $state nested proxies (shallow spread keeps Proxy stats).
		state.equipped = state.equipped.map((piece) => ({
			...piece,
			stats: new Proxy(
				{ ...piece.stats },
				{
					get(target, prop, receiver) {
						return Reflect.get(target, prop, receiver);
					}
				}
			)
		}));
		expect(() => structuredClone(state.equipped[0])).toThrow();
		expect(() => structuredClone(plainGearPiece(state.equipped[0]!))).not.toThrow();
		const plan = buildLoadoutSearchPlan(model, state);
		expect(plan).toMatchObject({ ok: true });
		if (!('ok' in plan) || plan.ok !== true) return;
		expect(() => structuredClone(plan)).not.toThrow();
	});

	it('gives a candidate for an empty slot its full stats (no neck worn)', () => {
		const model = loadModel();
		const state = stateWith(
			frostMageKey(model),
			[gear('eq:16', 'INVTYPE_2HWEAPON', 100, { slotId: 16 })],
			[gear('bag:neck', 'INVTYPE_NECK', 300)]
		);
		const result = searchBestBagLoadout(model, state);
		const neck = result.slotRows.find((r) => r.slotId === 2);
		expect(neck?.chosen?.key).toBe('bag:neck');
		expect(neck?.equipped).toBeNull();
		expect(neck?.isUpgrade).toBe(true);
		expect(result.delta).toBeGreaterThan(0);
	});

	it('swaps a worn two-hander for a stronger one-hand + off-hand pair', () => {
		const model = loadModel();
		const state = stateWith(
			frostMageKey(model),
			[gear('eq:16', 'INVTYPE_2HWEAPON', 100, { slotId: 16 })],
			[gear('bag:sword', 'INVTYPE_WEAPONMAINHAND', 80), gear('bag:orb', 'INVTYPE_HOLDABLE', 80)]
		);
		const result = searchBestBagLoadout(model, state);
		expect(result.slotRows.find((r) => r.slotId === 16)?.chosen?.key).toBe('bag:sword');
		expect(result.slotRows.find((r) => r.slotId === 17)?.chosen?.key).toBe('bag:orb');
		expect(result.delta).toBeGreaterThan(0);
	});

	it('shows the off-hand coming off when a two-hander wins', () => {
		const model = loadModel();
		const state = stateWith(
			frostMageKey(model),
			[
				gear('eq:16', 'INVTYPE_WEAPONMAINHAND', 100, { slotId: 16 }),
				gear('eq:17', 'INVTYPE_HOLDABLE', 100, { slotId: 17 })
			],
			[gear('bag:staff', 'INVTYPE_2HWEAPON', 500)]
		);
		const result = searchBestBagLoadout(model, state);
		expect(result.slotRows.find((r) => r.slotId === 16)?.chosen?.key).toBe('bag:staff');
		const offHand = result.slotRows.find((r) => r.slotId === 17);
		expect(offHand).toMatchObject({ chosen: null, isUpgrade: true });
		expect(offHand?.equipped?.key).toBe('eq:17');
	});

	it('does not add rows for slots that were and stay empty', () => {
		const model = loadModel();
		const state = stateWith(
			frostMageKey(model),
			[gear('eq:16', 'INVTYPE_2HWEAPON', 100, { slotId: 16 })],
			[]
		);
		const result = searchBestBagLoadout(model, state);
		expect(result.slotRows.map((r) => r.slotId)).toEqual([16]);
	});

	// Worn rings are only candidates for their own slot, so a bag ring paired
	// with the ring worn in the other slot has no mirrored pair to fall back on.
	it.each([
		{ worn11: 10, worn12: 300, replaced: 11, kept: 12 },
		{ worn11: 300, worn12: 10, replaced: 12, kept: 11 }
	])(
		'replaces the weaker worn ring (ring 1: $worn11, ring 2: $worn12)',
		({ worn11, worn12, replaced, kept }) => {
			const model = loadModel();
			for (const bagKey of ['season:ring', 'bag:ring']) {
				const state = stateWith(
					frostMageKey(model),
					[
						gear('eq:16', 'INVTYPE_2HWEAPON', 100, { slotId: 16 }),
						gear('armory:11:ring', 'INVTYPE_FINGER', worn11, { slotId: 11 }),
						gear('armory:12:ring', 'INVTYPE_FINGER', worn12, { slotId: 12 })
					],
					[gear(bagKey, 'INVTYPE_FINGER', 150)]
				);
				const result = searchBestBagLoadout(model, state);
				expect(result.slotRows.find((r) => r.slotId === replaced)?.chosen?.key).toBe(bagKey);
				expect(result.slotRows.find((r) => r.slotId === kept)?.chosen?.key).toBe(
					`armory:${kept}:ring`
				);
				expect(result.delta).toBeGreaterThan(0);
			}
		}
	);

	it.each([
		{
			name: 'worn rings plus a bag ring',
			equipped: [
				gear('armory:11:ring', 'INVTYPE_FINGER', 10, { slotId: 11 }),
				gear('armory:12:ring', 'INVTYPE_FINGER', 300, { slotId: 12 })
			],
			bags: [gear('season:ring', 'INVTYPE_FINGER', 150)]
		},
		{
			name: 'empty ring slots plus two bag rings',
			equipped: [],
			bags: [gear('bag:ring-a', 'INVTYPE_FINGER', 150), gear('bag:ring-b', 'INVTYPE_FINGER', 120)]
		},
		{
			name: 'one worn ring plus two bag rings',
			equipped: [gear('armory:12:ring', 'INVTYPE_FINGER', 50, { slotId: 12 })],
			bags: [
				gear('bag:ring-a', 'INVTYPE_FINGER', 150),
				gear('season:ring-b', 'INVTYPE_FINGER', 120)
			]
		}
	])('ring pair counts match the search ($name)', ({ equipped, bags }) => {
		const model = loadModel();
		const state = stateWith(
			frostMageKey(model),
			[gear('eq:16', 'INVTYPE_2HWEAPON', 100, { slotId: 16 }), ...equipped],
			bags
		);
		const parts = buildComboCountParts(state);
		expect(parts).not.toBeNull();
		if (!parts) return;
		const counted = countLoadoutCombinations(
			parts.slotCandidates,
			parts.weaponPairs,
			parts.tierRules
		);
		const leaves = countValidLoadoutLeaves(
			parts.slotCandidates,
			parts.weaponPairs,
			parts.tierRules
		);
		expect(counted).toBe(leaves);
		expect(searchBestBagLoadout(model, state).combinationsChecked).toBe(counted);
	});

	it('counts each pair of two bag rings once', () => {
		const model = loadModel();
		const state = stateWith(
			frostMageKey(model),
			[gear('eq:16', 'INVTYPE_2HWEAPON', 100, { slotId: 16 })],
			[gear('bag:ring-a', 'INVTYPE_FINGER', 150), gear('bag:ring-b', 'INVTYPE_FINGER', 120)]
		);
		// Ring 1 and ring 2 each: empty, A or B. Drop A+A, B+B and the mirror of A+B.
		expect(searchBestBagLoadout(model, state).combinationsChecked).toBe(9 - 2 - 1);
	});

	it('tells the player the tier set is kept without internal set keys', () => {
		const model = loadModel();
		const tier = { tierMatchKey: 'made-up-set:MAGE', isTierPiece: true };
		const state = stateWith(
			frostMageKey(model),
			[gear('eq:16', 'INVTYPE_2HWEAPON', 100, { slotId: 16 })],
			[
				gear('bag:t-head', 'INVTYPE_HEAD', 50, tier),
				gear('bag:t-shoulder', 'INVTYPE_SHOULDER', 50, tier),
				gear('bag:t-chest', 'INVTYPE_CHEST', 50, tier),
				gear('bag:t-legs', 'INVTYPE_LEGS', 50, tier)
			]
		);
		const plan = buildLoadoutSearchPlan(model, state);
		expect(plan).toMatchObject({ ok: true });
		expect(plan.warnings).toContain('Keeping your 4-piece tier set bonus.');
		expect(plan.warnings.join(' ')).not.toContain('made-up-set');
	});
});

describe('rankVaultOptions', () => {
	it('ranks vault helm and skips trinkets', () => {
		const model = loadModel();
		const profileKey = frostMageKey(model);
		const result = rankVaultOptions(model, sampleState(profileKey));
		expect(result.trinketCount).toBe(1);
		expect(result.rows).toHaveLength(1);
		expect(result.rows[0]?.piece.key).toBe('vault:1');
		expect(result.rows[0]?.delta).toBeGreaterThan(0);
	});

	it('returns empty reason when vault missing', () => {
		const model = loadModel();
		const state = sampleState(frostMageKey(model));
		state.vault = [];
		const result = rankVaultOptions(model, state);
		expect(result.rows).toHaveLength(0);
		expect(result.emptyReason).toMatch(/No Great Vault/);
	});
	it('does not rank an off-hand as an upgrade while a two-hander is worn', () => {
		const model = loadModel();
		const state = stateWith(
			frostMageKey(model),
			[gear('eq:16', 'INVTYPE_2HWEAPON', 300, { slotId: 16 })],
			[],
			[gear('vault:orb', 'INVTYPE_HOLDABLE', 250), gear('vault:helm', 'INVTYPE_HEAD', 200)]
		);
		const result = rankVaultOptions(model, state);
		expect(result.rows.map((r) => r.piece.key)).toEqual(['vault:helm']);
		expect(result.warnings.join(' ')).toMatch(/can't be used with the weapons you wear/);
	});

	it('scores an off-hand into an empty off-hand slot next to a one-hander', () => {
		const model = loadModel();
		const state = stateWith(
			frostMageKey(model),
			[gear('eq:16', 'INVTYPE_WEAPONMAINHAND', 200, { slotId: 16 })],
			[],
			[gear('vault:orb', 'INVTYPE_HOLDABLE', 250)]
		);
		const result = rankVaultOptions(model, state);
		expect(result.rows).toHaveLength(1);
		expect(result.rows[0]).toMatchObject({ slotId: 17, equipped: null });
		expect(result.rows[0]!.delta).toBeGreaterThan(0);
	});

	it('takes the worn off-hand away when scoring a vault two-hander', () => {
		const model = loadModel();
		const profileKey = frostMageKey(model);
		const mh = gear('eq:16', 'INVTYPE_WEAPONMAINHAND', 200, { slotId: 16 });
		const oh = gear('eq:17', 'INVTYPE_HOLDABLE', 256, { slotId: 17 });
		const staff = gear('vault:staff', 'INVTYPE_2HWEAPON', 300);
		const state = stateWith(profileKey, [mh, oh], [], [staff]);
		const result = rankVaultOptions(model, state);
		expect(result.rows).toHaveLength(1);
		const row = result.rows[0]!;
		expect(row.slotId).toBe(16);

		const predict = createSpecPredictor(model, profileKey);
		const s = state.stats;
		const base = predict(s.primary_stat, s.crit, s.haste, s.mastery, s.versatility);
		const swapped = (name: keyof GearPiece['stats']) =>
			s[name] + staff.stats[name] - mh.stats[name] - oh.stats[name];
		const expected =
			predict(
				swapped('primary_stat'),
				swapped('crit'),
				swapped('haste'),
				swapped('mastery'),
				swapped('versatility')
			) - base;
		expect(row.delta).toBeCloseTo(expected, 6);
	});

	it('skips a slot whose worn piece has no stat data, with its own message', () => {
		const model = loadModel();
		const unknownHelm = gear('eq:1', 'INVTYPE_HEAD', 0, { slotId: 1 });
		const state = stateWith(
			frostMageKey(model),
			[unknownHelm, gear('eq:16', 'INVTYPE_2HWEAPON', 300, { slotId: 16 })],
			[],
			[gear('vault:helm', 'INVTYPE_HEAD', 200)]
		);
		const result = rankVaultOptions(model, state);
		expect(result.rows).toHaveLength(0);
		expect(result.warnings.join(' ')).toMatch(/no stat data to compare against/);
		expect(result.warnings.join(' ')).not.toMatch(/unusable/);
	});

	for (const hunterSpec of ['MID2_Hunter_Marksmanship', 'MID2_Hunter_Beast_Mastery']) {
		it(`scores a vault bow against the worn bow for ${hunterSpec}`, () => {
			const model = loadModel();
			expect(model.specKeys).toContain(hunterSpec);
			const bow = { itemClass: 2, itemSubclass: 2 };
			const wornBow = gear('eq:16', 'INVTYPE_RANGED', 100, { ...bow, slotId: 16 });
			const vaultBow = gear('vault:bow', 'INVTYPE_RANGED', 300, bow);
			const state = stateWith(hunterSpec, [wornBow], [], [vaultBow]);
			const result = rankVaultOptions(model, state);
			expect(result.rows).toHaveLength(1);
			const row = result.rows[0]!;
			expect(row.slotId).toBe(16);
			expect(row.equipped?.key).toBe('eq:16');
			expect(row.delta).toBeGreaterThan(0);
			const expected = compareItemDelta(
				model,
				state.stats,
				wornBow.stats,
				vaultBow.stats,
				hunterSpec
			);
			expect(row.delta).toBeCloseTo(expected.delta, 6);
			expect(result.warnings.join(' ')).not.toMatch(/unusable/);
			expect(result.emptyReason).toBeUndefined();
		});
	}

	it('takes off both worn weapons when a vault gun replaces a main hand and off-hand', () => {
		const model = loadModel();
		const profileKey = 'MID2_Hunter_Survival';
		expect(model.specKeys).toContain(profileKey);
		const mh = gear('eq:16', 'INVTYPE_WEAPONMAINHAND', 100, {
			itemClass: 2,
			itemSubclass: 0,
			slotId: 16
		});
		const oh = gear('eq:17', 'INVTYPE_WEAPONOFFHAND', 80, {
			itemClass: 2,
			itemSubclass: 0,
			slotId: 17
		});
		const gun = gear('vault:gun', 'INVTYPE_RANGEDRIGHT', 300, { itemClass: 2, itemSubclass: 3 });
		const state = stateWith(profileKey, [mh, oh], [], [gun]);
		const result = rankVaultOptions(model, state);
		const row = result.rows.find((r) => r.piece.key === 'vault:gun');
		expect(row?.slotId).toBe(16);
		const both = Object.fromEntries(
			Object.keys(mh.stats).map((k) => [
				k,
				(mh.stats as Record<string, number>)[k]! + (oh.stats as Record<string, number>)[k]!
			])
		);
		const expected = compareItemDelta(model, state.stats, both, gun.stats, profileKey);
		expect(row?.delta).toBeCloseTo(expected.delta, 6);
	});

	it("fills a worn piece's missing ratings with the spec's own primary stat", () => {
		const model = loadModel();
		const raw = JSON.parse(
			readFileSync(join(here, '../../../../static/gearing/item-db-v1.json'), 'utf8')
		) as ItemDbJson;
		// A made-up helm with far more Strength than Intellect: a Frost Mage only
		// gets the Intellect, not the larger of the two.
		const helmId = 999_001;
		const itemDb = loadItemDbFromJson({
			...raw,
			items: {
				...raw.items,
				[helmId]: {
					name: 'Test Mixed Crown',
					quality: 3,
					level: 250,
					inv: 1,
					equipLoc: 'INVTYPE_HEAD',
					itemClass: 4,
					itemSubclass: 1,
					stats: [
						[4, 6000],
						[5, 2000],
						[32, 2900],
						[49, 4100]
					]
				}
			}
		});
		const profileKey = frostMageKey(model);
		const wornHelm: GearPiece = {
			key: 'eq:1',
			link: `item:${helmId}`,
			itemId: helmId,
			slotId: 1,
			ilvl: 250,
			equipLoc: 'INVTYPE_HEAD',
			source: 'equipped',
			stats: { primary_stat: 0, crit: 0, haste: 0, mastery: 0, versatility: 0 }
		};
		const state = stateWith(profileKey, [wornHelm], [], [gear('vault:helm', 'INVTYPE_HEAD', 200)]);
		const result = rankVaultOptions(model, state, { itemDb });
		const row = result.rows.find((r) => r.piece.key === 'vault:helm');
		const asIntellect = resolveItemStats(itemDb, helmId, {
			itemLevel: 250,
			primaryStat: 'intellect'
		}).stats.primary_stat;
		const asStrength = resolveItemStats(itemDb, helmId, {
			itemLevel: 250,
			primaryStat: 'strength'
		}).stats.primary_stat;
		expect(asIntellect).toBeGreaterThan(0);
		expect(asIntellect).toBeLessThan(asStrength);
		expect(row?.equipped?.stats.primary_stat).toBe(asIntellect);
	});

	it('reports vault items with no equipment slot apart from unusable ones', () => {
		const model = loadModel();
		const state = stateWith(
			frostMageKey(model),
			[gear('eq:16', 'INVTYPE_2HWEAPON', 300, { slotId: 16 })],
			[],
			[
				gear('vault:mystery', '', 200, { equipLoc: undefined }),
				gear('vault:plate', 'INVTYPE_HEAD', 200, { itemClass: 4, itemSubclass: 4 })
			]
		);
		const result = rankVaultOptions(model, state);
		expect(result.rows).toHaveLength(0);
		expect(result.warnings).toContain('Skipped 1 Great Vault item with no known equipment slot.');
		expect(result.warnings).toContain(
			"Skipped 1 Great Vault item that your class and spec can't use."
		);
	});
});
