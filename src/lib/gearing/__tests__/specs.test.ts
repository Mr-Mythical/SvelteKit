import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	classRelativeSpecLabel,
	formatProfileKey,
	labeledSpecsForClass,
	matchSpecKey
} from '../specs';

const KEYS = [
	'MID1_Mage_Frost',
	'MID1_Mage_Frost_Frostfire',
	'MID1_Mage_Fire',
	'MID1_Warrior_Arms',
	'MID1_Death_Knight_Frost',
	'MID1_Hunter_Beast_Mastery'
];

describe('labeledSpecsForClass', () => {
	it('limits to the loaded character class', () => {
		const mage = labeledSpecsForClass(KEYS, 'Mage');
		expect(mage.map((s) => s.profileKey)).toEqual([
			'MID1_Mage_Fire',
			'MID1_Mage_Frost',
			'MID1_Mage_Frost_Frostfire'
		]);
		expect(labeledSpecsForClass(KEYS, 'Death Knight').map((s) => s.profileKey)).toEqual([
			'MID1_Death_Knight_Frost'
		]);
	});

	it('uses compact labels when class is known', () => {
		expect(classRelativeSpecLabel(formatProfileKey('MID1_Mage_Frost_Frostfire'))).toBe(
			'Frost (Frostfire)'
		);
		expect(classRelativeSpecLabel(formatProfileKey('MID1_Hunter_Beast_Mastery'))).toBe(
			'Beast Mastery'
		);
	});
});

describe('formatProfileKey', () => {
	it('spells out shortened hero talent trees and odd spec bodies', () => {
		expect(classRelativeSpecLabel(formatProfileKey('MID2_Death_Knight_Frost_Rider'))).toBe(
			'Frost (Rider of the Apocalypse)'
		);
		expect(formatProfileKey('MID2_Death_Knight_Unholy_San').heroTalent).toBe("San'layn");
		expect(formatProfileKey("MID2_Death_Knight_Unholy_San'layn").heroTalent).toBe("San'layn");
		expect(formatProfileKey('MID2_Hunter_Survival_PL_DW').specName).toBe(
			'Survival (Pack Leader, dual wield)'
		);
		expect(formatProfileKey('MID2_Hunter_Beast_Mastery_Pack_Leader')).toMatchObject({
			className: 'Hunter',
			specName: 'Beast Mastery',
			heroTalent: 'Pack Leader'
		});
	});

	it('gives every shipped profile a readable label', () => {
		const path = resolve(process.cwd(), 'static/gearing/model-v6.json');
		const { spec_keys: keys } = JSON.parse(readFileSync(path, 'utf8')) as { spec_keys: string[] };
		// Hero trees the keys shorten, and the shortened Survival body.
		const shortenedHero = new Set(['Rider', 'San']);
		for (const key of keys) {
			const label = formatProfileKey(key);
			expect(label.className).not.toBe('');
			expect(label.specName).not.toBe('');
			expect(label.specName, key).not.toMatch(/\bPl Dw\b/);
			expect(shortenedHero.has(label.heroTalent ?? ''), `${key} → ${label.label}`).toBe(false);
		}
	});
});

describe('matchSpecKey', () => {
	const MODEL_KEYS = [
		'MID2_Mage_Fire',
		'MID2_Mage_Fire_Frostfire',
		'MID2_Mage_Frost',
		'MID2_Mage_Frost_Frostfire',
		'MID2_Death_Knight_Unholy',
		"MID2_Death_Knight_Unholy_San'layn",
		'MID2_Hunter_Beast_Mastery'
	];

	it('prefers the base spec when no hero talent is given', () => {
		expect(matchSpecKey(MODEL_KEYS, { classToken: 'mage', specToken: 'frost' })).toBe(
			'MID2_Mage_Frost'
		);
		expect(matchSpecKey(MODEL_KEYS, { classToken: 'Mage', specToken: 'Fire' })).toBe(
			'MID2_Mage_Fire'
		);
	});

	it('matches spec and hero tokens as whole words', () => {
		expect(
			matchSpecKey(MODEL_KEYS, { classToken: 'mage', specToken: 'frost', heroToken: 'frostfire' })
		).toBe('MID2_Mage_Frost_Frostfire');
		expect(
			matchSpecKey(MODEL_KEYS, { classToken: 'mage', specToken: 'fire', heroToken: 'frostfire' })
		).toBe('MID2_Mage_Fire_Frostfire');
		expect(matchSpecKey(MODEL_KEYS, { classToken: 'mage', specToken: 'arcane' })).toBeNull();
	});

	it('matches multi-word classes, hero talents and specs', () => {
		expect(
			matchSpecKey(MODEL_KEYS, {
				classToken: 'deathknight',
				specToken: 'unholy',
				heroToken: 'sanlayn'
			})
		).toBe("MID2_Death_Knight_Unholy_San'layn");
		expect(matchSpecKey(MODEL_KEYS, { classToken: 'Death Knight', specToken: 'Unholy' })).toBe(
			'MID2_Death_Knight_Unholy'
		);
		// Battle.net's first word of "Beast Mastery".
		expect(matchSpecKey(MODEL_KEYS, { classToken: 'Hunter', specToken: 'Beast' })).toBe(
			'MID2_Hunter_Beast_Mastery'
		);
	});
});
