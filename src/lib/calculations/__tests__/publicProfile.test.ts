import { describe, expect, it } from 'vitest';
import {
	battletagFromParam,
	isPublicProfile,
	ownProfileOf,
	parseBattletag,
	profilePath
} from '../publicProfile';

describe('parseBattletag', () => {
	it('splits a BattleTag into its name and number', () => {
		expect(parseBattletag('Thrall#1234')).toEqual({ name: 'Thrall', number: '1234' });
		expect(parseBattletag('Ünïcode#21234')).toEqual({ name: 'Ünïcode', number: '21234' });
		expect(parseBattletag(' Jaina2 # 987654 ')).toEqual({ name: 'Jaina2', number: '987654' });
	});

	it('rejects what is not a BattleTag', () => {
		for (const text of [
			'',
			null,
			undefined,
			'Unknown',
			'Thrall',
			'Thrall#',
			'#1234',
			'Thrall#12',
			'Thrall#12a4',
			'Th rall#1234',
			'Thrall-1234',
			'Thrall/../x#1234',
			'T#1234',
			`${'a'.repeat(25)}#1234`
		]) {
			expect(parseBattletag(text), String(text)).toBeNull();
		}
	});
});

describe('profilePath and battletagFromParam', () => {
	it('writes the # as a hyphen', () => {
		expect(profilePath('Thrall#1234')).toBe('/profile/Thrall-1234');
		expect(battletagFromParam('Thrall-1234')).toBe('Thrall#1234');
	});

	it('goes there and back with letters outside ASCII', () => {
		const path = profilePath('Ünïcode#21234');
		expect(path).toBe('/profile/%C3%9Cn%C3%AFcode-21234');
		// The router hands over the decoded segment.
		const param = decodeURIComponent(path!.slice('/profile/'.length));
		expect(battletagFromParam(param)).toBe('Ünïcode#21234');
	});

	it('has no path for text that is not a BattleTag', () => {
		expect(profilePath('Unknown')).toBeNull();
		expect(profilePath(null)).toBeNull();
	});

	it('reads no BattleTag from other addresses', () => {
		for (const param of [
			'',
			'Thrall',
			'Thrall-',
			'-1234',
			'Thrall#1234',
			'a-b-1234',
			'Thrall-12'
		]) {
			expect(battletagFromParam(param), param).toBeNull();
		}
	});
});

describe('isPublicProfile', () => {
	it('is public only when the preference is exactly true', () => {
		expect(isPublicProfile({ publicProfile: true })).toBe(true);
		for (const preferences of [
			null,
			undefined,
			{},
			'publicProfile',
			{ publicProfile: 'true' },
			{ publicProfile: 1 },
			{ publicProfile: false },
			{ mainCharacter: 'eu:draenor:thrall' }
		]) {
			expect(isPublicProfile(preferences), JSON.stringify(preferences)).toBe(false);
		}
	});
});

describe('ownProfileOf', () => {
	it('gives the address and whether it is public', () => {
		expect(ownProfileOf({ battletag: 'Thrall#1234', preferences: {} })).toEqual({
			path: '/profile/Thrall-1234',
			public: false
		});
		expect(
			ownProfileOf({ battletag: 'Thrall#1234', preferences: { publicProfile: true } })
		).toEqual({ path: '/profile/Thrall-1234', public: true });
	});

	it('is null without a BattleTag', () => {
		expect(ownProfileOf(null)).toBeNull();
		expect(ownProfileOf({ battletag: null, preferences: { publicProfile: true } })).toBeNull();
		expect(ownProfileOf({ battletag: 'Unknown', preferences: {} })).toBeNull();
	});
});
