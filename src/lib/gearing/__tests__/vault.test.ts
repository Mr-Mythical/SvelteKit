import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadModelFromJson, type WebModelJson } from '../model';
import { rankVaultOptions } from '../vault';
import type { CharacterState, GearPiece } from '../types';

const here = dirname(fileURLToPath(import.meta.url));
const model = loadModelFromJson(
	JSON.parse(
		readFileSync(join(here, '../../../../static/gearing/model-v6.json'), 'utf8')
	) as WebModelJson
);
const FROST_MAGE = 'MID2_Mage_Frost';

let nextItemId = 9500;

function vaultPiece(equipLoc: string | undefined, extra: Partial<GearPiece> = {}): GearPiece {
	const itemId = nextItemId++;
	return {
		key: `vault:${itemId}`,
		link: `item:${itemId}`,
		itemId,
		name: `Test vault ${itemId}`,
		equipLoc,
		source: 'vault',
		stats: { primary_stat: 200, crit: 40, haste: 40, mastery: 40, versatility: 40 },
		...extra
	};
}

function stateWith(vault: GearPiece[], profileKey = FROST_MAGE): CharacterState {
	return {
		profileKey,
		stats: { primary_stat: 2000, crit: 800, haste: 700, mastery: 900, versatility: 500 },
		equipped: [],
		bags: [],
		vault,
		exportMeta: { schemaVersion: 1 }
	};
}

describe('rankVaultOptions warnings', () => {
	it('counts one skipped item in the singular and several in the plural', () => {
		expect(model.specKeys).toContain(FROST_MAGE);
		const one = rankVaultOptions(model, stateWith([vaultPiece(undefined)]));
		expect(one.warnings).toEqual(['Skipped 1 Great Vault item with no known equipment slot.']);

		const plate = { itemClass: 4, itemSubclass: 4 };
		const several = rankVaultOptions(
			model,
			stateWith([vaultPiece('INVTYPE_HEAD', plate), vaultPiece('INVTYPE_CHEST', plate)])
		);
		expect(several.warnings).toEqual([
			"Skipped 2 Great Vault items that your class and spec can't use."
		]);
	});

	it('says when an item has no stat data', () => {
		const noStats = { primary_stat: 0, crit: 0, haste: 0, mastery: 0, versatility: 0 };
		const result = rankVaultOptions(
			model,
			stateWith([vaultPiece('INVTYPE_HEAD', { stats: noStats })])
		);
		expect(result.warnings).toEqual(['Skipped 1 Great Vault item with no stat data to score.']);
	});

	it('explains skipped trinkets plainly', () => {
		const one = rankVaultOptions(model, stateWith([vaultPiece('INVTYPE_TRINKET')]));
		expect(one.warnings).toEqual([
			"1 Great Vault trinket skipped: gear plans don't score trinkets."
		]);
		expect(one.emptyReason).toBe(
			"The Great Vault only offers trinkets this week, and gear plans don't score trinkets."
		);
		const two = rankVaultOptions(
			model,
			stateWith([vaultPiece('INVTYPE_TRINKET'), vaultPiece('INVTYPE_TRINKET')])
		);
		expect(two.warnings).toEqual([
			"2 Great Vault trinkets skipped: gear plans don't score trinkets."
		]);
	});

	it('asks for a spec before ranking', () => {
		const result = rankVaultOptions(model, stateWith([vaultPiece('INVTYPE_HEAD')], ''));
		expect(result.warnings).toEqual(['Pick your spec before ranking Great Vault items.']);
		expect(result.rows).toEqual([]);
	});
});
