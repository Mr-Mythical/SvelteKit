import { describe, expect, it } from 'vitest';
import { mainAmong, preferredMain } from '../preferences';

describe('preferredMain', () => {
	it('reads the main a player picked', () => {
		expect(preferredMain({ mainCharacter: 'eu:tarren-mill:thrall' })).toBe('eu:tarren-mill:thrall');
		expect(preferredMain({ mainCharacter: 'eu:tarren-mill:thrall', publicProfile: false })).toBe(
			'eu:tarren-mill:thrall'
		);
	});

	it('is null when nothing usable was stored', () => {
		for (const preferences of [null, undefined, {}, 'eu:x:y', 7, { mainCharacter: 7 }, []]) {
			expect(preferredMain(preferences), JSON.stringify(preferences)).toBeNull();
		}
	});
});

describe('mainAmong', () => {
	// Highest score first, as every list of an account's characters comes.
	const characters = [{ key: 'eu:tarren-mill:thrall' }, { key: 'eu:tarren-mill:jaina' }];

	it('is the character the player picked when it is among them', () => {
		expect(mainAmong(characters, 'eu:tarren-mill:jaina')).toBe(characters[1]);
	});

	it('is the first, the highest score, when nothing was picked', () => {
		expect(mainAmong(characters, null)).toBe(characters[0]);
	});

	it('is the first when the pick is not among them: deleted, moved or hidden', () => {
		expect(mainAmong(characters, 'eu:draenor:velen')).toBe(characters[0]);
	});

	it('is nobody without characters', () => {
		expect(mainAmong([], 'eu:tarren-mill:thrall')).toBeNull();
		expect(mainAmong([], null)).toBeNull();
	});
});
