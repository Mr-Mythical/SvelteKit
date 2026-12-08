import { describe, expect, it } from 'vitest';
import {
	buildProfiles,
	isPublicProfile,
	ownProfileOf,
	profileScores,
	type ProfileCharacterRow
} from '../publicProfile';

describe('isPublicProfile', () => {
	it('is public for an account that never chose', () => {
		for (const preferences of [null, undefined, {}, { mainCharacter: 'eu:draenor:thrall' }]) {
			expect(isPublicProfile(preferences), JSON.stringify(preferences)).toBe(true);
		}
	});

	it('is private only when the player stored false', () => {
		expect(isPublicProfile({ publicProfile: false })).toBe(false);
		expect(isPublicProfile({ publicProfile: false, mainCharacter: 'eu:draenor:thrall' })).toBe(
			false
		);
		// Anything else is not a choice for private.
		for (const preferences of [
			{ publicProfile: true },
			{ publicProfile: 'false' },
			{ publicProfile: 0 },
			{ publicProfile: null },
			'publicProfile',
			[false]
		]) {
			expect(isPublicProfile(preferences), JSON.stringify(preferences)).toBe(true);
		}
	});
});

const READ = new Date('2026-12-01T10:00:00Z');

function row(overrides: Partial<ProfileCharacterRow>): ProfileCharacterRow {
	return {
		userId: 'u1',
		preferences: {},
		fetchedAt: READ,
		region: 'eu',
		realmSlug: 'tarren-mill',
		characterName: 'Thrall',
		className: 'Shaman',
		level: 90,
		...overrides
	};
}

const thrall = row({});
const jaina = row({ characterName: 'Jaina', className: 'Mage' });
const velen = row({ realmSlug: 'draenor', characterName: 'Velen', className: null });
const khadgar = row({ characterName: 'Khadgar', className: 'Mage' });
const sylvanas = row({ userId: 'u2', characterName: 'Sylvanas', className: 'Hunter' });

const scores = new Map([
	['eu:tarren-mill:thrall', { score: 3250.4, className: 'Shaman' }],
	['eu:tarren-mill:jaina', { score: 2900, className: 'Mage' }],
	['eu:draenor:velen', { score: 2881.6, className: 'Priest' }],
	['eu:tarren-mill:khadgar', { score: 0, className: 'Mage' }],
	['eu:tarren-mill:sylvanas', { score: 2401, className: 'Hunter' }]
]);
const none: ReadonlySet<string> = new Set();
const names = (profile: { characters: { name: string }[] }) =>
	profile.characters.map((c) => c.name);

describe('buildProfiles', () => {
	it('makes one profile for each account, highest score first', () => {
		const profiles = buildProfiles([velen, khadgar, sylvanas, jaina, thrall], {
			hidden: none,
			scores
		});
		expect(profiles).toHaveLength(2);
		const mine = profiles.find((p) => p.userId === 'u1')!;
		expect(names(mine)).toEqual(['Thrall', 'Jaina', 'Velen', 'Khadgar']);
		expect(mine.characters[0]).toEqual({
			key: 'eu:tarren-mill:thrall',
			name: 'Thrall',
			className: 'Shaman',
			href: '/character/eu/tarren-mill/thrall',
			// A whole number, as every page shows it.
			score: 3250
		});
		// The class comes from the stored score when the account's list has none.
		expect(mine.characters[2]).toMatchObject({ name: 'Velen', className: 'Priest', score: 2882 });
		// A score of 0 is no score.
		expect(mine.characters[3].score).toBeNull();
		expect(profileScores(mine)).toEqual([3250, 2900, 2882]);
		expect(names(profiles.find((p) => p.userId === 'u2')!)).toEqual(['Sylvanas']);
	});

	it('puts the higher level first among characters without a score, then by name', () => {
		const [profile] = buildProfiles(
			[
				row({ characterName: 'Zul', level: 90 }),
				row({ characterName: 'Anduin', level: 90 }),
				row({ characterName: 'Old', level: 80 })
			],
			{ hidden: none, scores: new Map() }
		);
		expect(names(profile)).toEqual(['Anduin', 'Zul', 'Old']);
	});

	it('takes the highest score as the main until the player picks one', () => {
		const [profile] = buildProfiles([jaina, velen, thrall], { hidden: none, scores });
		expect(profile.main).toMatchObject({ name: 'Thrall', key: 'eu:tarren-mill:thrall' });
	});

	it('takes the main the player picked', () => {
		const picked = (mainCharacter: string, hidden: ReadonlySet<string> = none) =>
			buildProfiles(
				[thrall, jaina, velen].map((c) => ({ ...c, preferences: { mainCharacter } })),
				{ hidden, scores }
			)[0].main.name;
		expect(picked('eu:draenor:velen')).toBe('Velen');
		expect(picked('eu:tarren-mill:jaina')).toBe('Jaina');
		// A main whose page is hidden, or one no longer on the account, is not shown as one.
		expect(picked('eu:draenor:velen', new Set(['eu:draenor:velen']))).toBe('Thrall');
		expect(picked('eu:draenor:somebody-else')).toBe('Thrall');
	});

	it('leaves hidden characters out, and an account with nothing else to show', () => {
		const profiles = buildProfiles([thrall, jaina, sylvanas], {
			hidden: new Set(['eu:tarren-mill:thrall', 'eu:tarren-mill:sylvanas']),
			scores
		});
		expect(profiles).toHaveLength(1);
		expect(names(profiles[0])).toEqual(['Jaina']);
		expect(profiles[0].main.name).toBe('Jaina');
		expect(profileScores(profiles[0])).toEqual([2900]);
	});

	it('marks a private profile and still builds it', () => {
		const profiles = buildProfiles(
			[
				thrall,
				{ ...sylvanas, preferences: { publicProfile: false } },
				row({ userId: 'u3', characterName: 'Anduin', preferences: { publicProfile: true } })
			],
			{ hidden: none, scores }
		);
		expect(profiles.map((p) => [p.userId, p.public])).toEqual([
			['u1', true],
			['u2', false],
			['u3', true]
		]);
	});

	it('gives a character two accounts list to the one read last', () => {
		const older = new Date(READ.getTime() - 86_400_000);
		const profiles = buildProfiles(
			[
				// The old account still lists Jaina, which has moved to another Battle.net account.
				{ ...thrall, fetchedAt: older },
				{ ...jaina, fetchedAt: older },
				row({ userId: 'u2', characterName: 'Jaina', className: 'Mage' }),
				sylvanas
			],
			{ hidden: none, scores }
		);
		expect(names(profiles.find((p) => p.userId === 'u1')!)).toEqual(['Thrall']);
		expect(names(profiles.find((p) => p.userId === 'u2')!)).toEqual(['Jaina', 'Sylvanas']);
	});

	it('keeps such a character out of the old account even when the new one is private', () => {
		const older = new Date(READ.getTime() - 86_400_000);
		const hide = { publicProfile: false };
		const profiles = buildProfiles(
			[
				{ ...thrall, fetchedAt: older },
				{ ...jaina, fetchedAt: older },
				row({ userId: 'u2', characterName: 'Jaina', preferences: hide })
			],
			{ hidden: none, scores }
		);
		const shown = profiles.filter((p) => p.public);
		expect(shown).toHaveLength(1);
		expect(names(shown[0])).toEqual(['Thrall']);
	});

	it('decides the same way every time when two accounts were read at once', () => {
		const pair = [thrall, row({ userId: 'u0' })];
		const owner = (rows: ProfileCharacterRow[]) =>
			buildProfiles(rows, { hidden: none, scores }).map((p) => p.userId);
		expect(owner(pair)).toEqual(['u0']);
		expect(owner([...pair].reverse())).toEqual(['u0']);
	});

	it('is empty without characters', () => {
		expect(buildProfiles([], { hidden: none, scores })).toEqual([]);
	});
});

describe('ownProfileOf', () => {
	const stored = [thrall, jaina, velen].map(
		({ userId: _userId, preferences: _preferences, ...c }) => c
	);

	it('gives the main that stands for the account and whether it is public', () => {
		expect(ownProfileOf('u1', stored, { preferences: {}, hidden: none, scores })).toEqual({
			public: true,
			picked: null,
			main: {
				key: 'eu:tarren-mill:thrall',
				name: 'Thrall',
				className: 'Shaman',
				href: '/character/eu/tarren-mill/thrall',
				score: 3250
			}
		});
	});

	it('keeps what the player picked apart from who stands in for it', () => {
		const preferences = { mainCharacter: 'eu:draenor:velen', publicProfile: false };
		const own = ownProfileOf('u1', stored, { preferences, hidden: none, scores });
		expect(own).toMatchObject({ public: false, picked: 'eu:draenor:velen' });
		expect(own.main?.name).toBe('Velen');
		// Hidden: the pick stays, and the highest score stands in for others.
		const hidden = ownProfileOf('u1', stored, {
			preferences,
			hidden: new Set(['eu:draenor:velen']),
			scores
		});
		expect(hidden.picked).toBe('eu:draenor:velen');
		expect(hidden.main?.name).toBe('Thrall');
	});

	it('has no main without a character to show', () => {
		expect(ownProfileOf('u1', [], { preferences: null, hidden: none, scores })).toEqual({
			public: true,
			picked: null,
			main: null
		});
		const allHidden = ownProfileOf('u1', stored, {
			preferences: {},
			hidden: new Set(['eu:tarren-mill:thrall', 'eu:tarren-mill:jaina', 'eu:draenor:velen']),
			scores
		});
		expect(allHidden.main).toBeNull();
	});
});
