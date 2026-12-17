import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadModelFromJson, type WebModelJson } from '../model';
import { loadItemDbFromJson, resolveItemStats, type ItemDbJson } from '../itemDb';
import { loadSeasonLootFromJson, type SeasonLootJson } from '../season';
import type { ArmoryCharacterResponse } from '../armory';
import type { LoadedGameData } from '../loadGameData';
import { characterScoring, crestPlan, unmodelledSpecReason, vaultPlan } from '../characterPlans';
import { computeFarmPicks } from '../farmPicks';

function readJson<T>(file: string): T {
	return JSON.parse(readFileSync(resolve(process.cwd(), 'static/gearing', file), 'utf8')) as T;
}

const itemDb = loadItemDbFromJson(readJson<ItemDbJson>('item-db-v1.json'));
const seasonLoot = loadSeasonLootFromJson(readJson<SeasonLootJson>('season-loot-v1.json'));
const data = {
	model: loadModelFromJson(readJson<WebModelJson>('model-v6.json')),
	itemDb,
	seasonLoot,
	tierSets: null
} as unknown as LoadedGameData;

/** A Fire Mage in Champion-track season gear (cloth, a staff), like a fresh 90. */
function fireMage(): ArmoryCharacterResponse {
	const slots: [string, string[], 'cloth' | 'staff' | null][] = [
		['HEAD', ['INVTYPE_HEAD'], 'cloth'],
		['NECK', ['INVTYPE_NECK'], null],
		['SHOULDER', ['INVTYPE_SHOULDER'], 'cloth'],
		['BACK', ['INVTYPE_CLOAK'], null],
		['CHEST', ['INVTYPE_ROBE', 'INVTYPE_CHEST'], 'cloth'],
		['WRIST', ['INVTYPE_WRIST'], 'cloth'],
		['HANDS', ['INVTYPE_HAND'], 'cloth'],
		['WAIST', ['INVTYPE_WAIST'], 'cloth'],
		['LEGS', ['INVTYPE_LEGS'], 'cloth'],
		['FEET', ['INVTYPE_FEET'], 'cloth'],
		['FINGER_1', ['INVTYPE_FINGER'], null],
		['FINGER_2', ['INVTYPE_FINGER'], null],
		['TRINKET_1', ['INVTYPE_TRINKET'], null],
		['TRINKET_2', ['INVTYPE_TRINKET'], null],
		['MAIN_HAND', ['INVTYPE_2HWEAPON'], 'staff']
	];
	const used = new Set<number>();
	const equipped = slots.flatMap(([slot, locs, kind]) => {
		const item = seasonLoot.items.find((it) => {
			const entry = itemDb.items[String(it.itemId)];
			if (!entry || used.has(it.itemId) || !locs.includes(it.equipLoc)) return false;
			if (kind === 'cloth') return entry.itemSubclass === 1;
			if (kind === 'staff') return entry.itemClass === 2 && entry.itemSubclass === 10;
			return true;
		});
		if (!item) return [];
		used.add(item.itemId);
		const champion = item.tracks.Champion;
		// Rank 1 of the Champion track, so crest upgrades are available.
		const bonusId = seasonLoot.tracks.Champion.ranks[0].bonusId;
		return [
			{
				slot,
				itemId: item.itemId,
				bonusIds: bonusId ? [bonusId] : [],
				itemLevel: seasonLoot.tracks.Champion.ranks[0].ilvl,
				name: item.name,
				inventoryType: champion ? item.equipLoc.replace('INVTYPE_', '') : undefined
			}
		];
	});
	return {
		name: 'Thrall',
		realm: 'Tarren Mill',
		region: 'eu',
		level: 90,
		characterClass: 'Mage',
		activeSpec: 'Fire',
		equipped,
		notes: []
	};
}

describe('character plans', () => {
	const character = fireMage();

	it('maps a damage spec onto the model and skips unmodelled specs', () => {
		expect(characterScoring(data, character)?.spec).toBe('MID2_Mage_Fire');
		expect(
			characterScoring(data, { ...character, activeSpec: 'Holy', characterClass: 'Paladin' })
		).toBeNull();
	});

	it('names the spec the gear model is missing, damage specs included', () => {
		const balance = { ...character, activeSpec: 'Balance', characterClass: 'Druid' };
		expect(characterScoring(data, balance)).toBeNull();
		expect(computeFarmPicks(data, balance)).toEqual({
			kind: 'unavailable',
			reason: "Gear plans don't cover Balance Druid yet."
		});
		expect(unmodelledSpecReason({ activeSpec: null, characterClass: 'Druid' })).toBe(
			"Gear plans need the character's spec, and Battle.net didn't say which one is active."
		);
	});

	it('ranks bosses to farm with positive upgrades', () => {
		const result = computeFarmPicks(data, character);
		expect(result.kind).toBe('ok');
		if (result.kind !== 'ok') return;
		expect(result.picks.length).toBeGreaterThan(0);
		expect(result.picks.every((p) => p.bestDps > 0)).toBe(true);
	});

	it('spends crests on upgrades that add DPS, within the balance', () => {
		const scoring = characterScoring(data, character)!;
		const champion = itemDb.crests.currencies.find((c) => c.name.startsWith('Champion'))!;
		const plan = crestPlan(data, scoring, { [champion.id]: 100 });
		expect(plan.steps.length).toBeGreaterThan(0);
		expect(plan.totalDps).toBeGreaterThan(0);
		expect(plan.spent[champion.id]).toBeLessThanOrEqual(100);
	});

	it('ranks Great Vault items from an addon export', () => {
		const scoring = characterScoring(data, character)!;
		const staff = seasonLoot.items.find((it) => {
			const e = itemDb.items[String(it.itemId)];
			return (
				e?.itemClass === 2 &&
				e.itemSubclass === 10 &&
				!character.equipped.some((p) => p.itemId === it.itemId)
			);
		})!;
		const hero = staff.tracks.Hero!;
		const resolved = resolveItemStats(itemDb, staff.itemId, {
			itemLevel: hero.ilvl,
			bonusIds: hero.bonusIds
		});
		const exportText = JSON.stringify({
			schemaVersion: 1,
			profileKey: scoring.spec,
			stats: scoring.stats,
			equipped: scoring.state.equipped,
			bags: [],
			vault: [
				{
					itemId: staff.itemId,
					name: staff.name,
					equipLoc: staff.equipLoc,
					ilvl: hero.ilvl,
					source: 'vault',
					stats: resolved.stats
				}
			]
		});
		const plan = vaultPlan(data, exportText, scoring.spec);
		expect(plan.kind).toBe('ok');
		if (plan.kind !== 'ok') return;
		expect(plan.rows).toHaveLength(1);
		expect(plan.rows[0].delta).toBeGreaterThan(0);
	});

	/** An export with one Hero-track staff in the vault, plus any extra vault entries. */
	function vaultExport(profileKey: string, extraVault: unknown[] = []): string {
		const scoring = characterScoring(data, character)!;
		const staff = seasonLoot.items.find((it) => {
			const e = itemDb.items[String(it.itemId)];
			return (
				e?.itemClass === 2 &&
				e.itemSubclass === 10 &&
				!character.equipped.some((p) => p.itemId === it.itemId)
			);
		})!;
		const hero = staff.tracks.Hero!;
		const resolved = resolveItemStats(itemDb, staff.itemId, {
			itemLevel: hero.ilvl,
			bonusIds: hero.bonusIds
		});
		return JSON.stringify({
			schemaVersion: 1,
			profileKey,
			stats: scoring.stats,
			equipped: scoring.state.equipped,
			bags: [],
			vault: [
				{
					itemId: staff.itemId,
					name: staff.name,
					equipLoc: staff.equipLoc,
					ilvl: hero.ilvl,
					source: 'vault',
					stats: resolved.stats
				},
				...extraVault
			]
		});
	}

	it("uses the character's spec when the export names a profile the model lacks", () => {
		const scoring = characterScoring(data, character)!;
		const plan = vaultPlan(data, vaultExport('MID1_Mage_Fire'), scoring.spec);
		expect(plan.kind).toBe('ok');
		if (plan.kind !== 'ok') return;
		expect(plan.rows).toHaveLength(1);
	});

	it('says when the export had vault entries it could not read', () => {
		const scoring = characterScoring(data, character)!;
		const plan = vaultPlan(data, vaultExport(scoring.spec, [{ name: 'Broken' }]), scoring.spec);
		expect(plan.kind).toBe('ok');
		if (plan.kind !== 'ok') return;
		expect(plan.rows).toHaveLength(1);
		expect(plan.warnings).toContain('Skipped 1 Great Vault item the export could not read.');
	});

	it('explains an export without vault items', () => {
		const plan = vaultPlan(
			data,
			'{"schemaVersion":1,"equipped":[],"bags":[],"vault":[]}',
			'MID2_Mage_Fire'
		);
		expect(plan).toMatchObject({ kind: 'error' });
		expect(vaultPlan(data, 'not json', 'MID2_Mage_Fire')).toMatchObject({ kind: 'error' });
	});
});
