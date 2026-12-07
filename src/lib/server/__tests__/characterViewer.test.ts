import { describe, expect, it } from 'vitest';
import { ownsCharacter } from '../characterViewer';
import type { StoredCharacter } from '$lib/data/myWow/userCharacters';

const thrall: StoredCharacter = {
	region: 'eu',
	realmSlug: 'tarren-mill',
	realmName: 'Tarren Mill',
	characterName: 'Thrall',
	level: 90,
	className: 'Mage',
	raceName: null,
	faction: null,
	fetchedAt: new Date()
};

describe('ownsCharacter', () => {
	it('matches the roster case-insensitively', () => {
		expect(ownsCharacter([thrall], { region: 'eu', realm: 'tarren-mill', name: 'thrall' })).toBe(
			true
		);
	});

	it('needs the same region, realm and name', () => {
		expect(ownsCharacter([thrall], { region: 'us', realm: 'tarren-mill', name: 'thrall' })).toBe(
			false
		);
		expect(ownsCharacter([thrall], { region: 'eu', realm: 'draenor', name: 'thrall' })).toBe(false);
		expect(ownsCharacter([], { region: 'eu', realm: 'tarren-mill', name: 'thrall' })).toBe(false);
	});
});
