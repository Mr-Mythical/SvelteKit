import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { getMinTierSetPieces, getTierPieceMap, loadTierSetsFromJson } from '../tier';
import { tierSummary } from '../tierSummary';

beforeAll(() => {
	const path = resolve(process.cwd(), 'static/gearing/tier-sets-v1.json');
	loadTierSetsFromJson(JSON.parse(readFileSync(path, 'utf8')));
});

/** The installed tier piece ids for one class, in map order. */
function tierIdsFor(classToken: string): number[] {
	return [...getTierPieceMap()].filter(([, i]) => i.classToken === classToken).map(([id]) => id);
}

describe('tierSummary', () => {
	it('returns null without a class', () => {
		expect(tierSummary(null, [])).toBeNull();
	});

	it('counts worn tier pieces for the character class and names the missing slots', () => {
		const mageIds = tierIdsFor('MAGE');
		expect(mageIds.length).toBeGreaterThanOrEqual(2);
		const summary = tierSummary('Mage', [
			{ slot: 'HEAD', itemId: mageIds[0]! },
			{ slot: 'CHEST', itemId: mageIds[1]! },
			{ slot: 'LEGS', itemId: 1 }
		]);
		expect(summary).toEqual({
			count: 2,
			needed: getMinTierSetPieces(),
			missingSlots: ['shoulders', 'hands', 'legs']
		});
	});

	it("does not count another class's tier", () => {
		const warriorId = tierIdsFor('WARRIOR')[0]!;
		const summary = tierSummary('Mage', [{ slot: 'HEAD', itemId: warriorId }]);
		expect(summary?.count).toBe(0);
	});

	it('reads multi-word class names', () => {
		const dkId = tierIdsFor('DEATHKNIGHT')[0]!;
		expect(tierSummary('Death Knight', [{ slot: 'HEAD', itemId: dkId }])?.count).toBe(1);
	});
});
