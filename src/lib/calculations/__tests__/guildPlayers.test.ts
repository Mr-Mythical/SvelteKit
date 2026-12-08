import { describe, expect, it } from 'vitest';
import { buildGuildPlayers, privateOnRoster } from '../guildPlayers';
import { buildProfiles, type ProfileCharacterRow } from '../publicProfile';

function row(overrides: Partial<ProfileCharacterRow>): ProfileCharacterRow {
	return {
		userId: 'u1',
		preferences: {},
		fetchedAt: new Date('2026-12-01T10:00:00Z'),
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
const velen = row({ realmSlug: 'draenor', characterName: 'Velen', className: 'Priest' });
const khadgar = row({ characterName: 'Khadgar', className: 'Mage' });
const sylvanas = row({ userId: 'u2', characterName: 'Sylvanas', className: 'Hunter' });
const nathanos = row({ userId: 'u2', characterName: 'Nathanos', className: 'Hunter' });

const scores = new Map([
	['eu:tarren-mill:thrall', { score: 3250.4, className: 'Shaman' }],
	['eu:tarren-mill:jaina', { score: 2900, className: 'Mage' }],
	['eu:draenor:velen', { score: 2881.6, className: 'Priest' }],
	['eu:tarren-mill:khadgar', { score: 0, className: 'Mage' }],
	['eu:tarren-mill:sylvanas', { score: 2401, className: 'Hunter' }]
]);
const roster = new Set([
	'eu:tarren-mill:thrall',
	'eu:tarren-mill:jaina',
	'eu:tarren-mill:khadgar',
	'eu:tarren-mill:sylvanas'
]);
const none: ReadonlySet<string> = new Set();

const profilesOf = (rows: ProfileCharacterRow[], hidden: ReadonlySet<string> = none) =>
	buildProfiles(rows, { hidden, scores });
const mains = (players: { main: { name: string } }[]) => players.map((p) => p.main.name);

describe('buildGuildPlayers', () => {
	it('lists each player under their main, with their characters on the roster', () => {
		const players = buildGuildPlayers(profilesOf([velen, khadgar, sylvanas, jaina, thrall]), {
			roster
		});
		expect(players).toHaveLength(2);
		const [first, second] = players;
		expect(first).toMatchObject({
			main: {
				key: 'eu:tarren-mill:thrall',
				name: 'Thrall',
				className: 'Shaman',
				href: '/character/eu/tarren-mill/thrall',
				score: 3250
			},
			// Whole scores, highest first; a character without a score has none.
			scores: [3250, 2900, 2882],
			characters: 4,
			supporter: false,
			you: false
		});
		// Velen is on the account but not in this guild.
		expect(first.here.map((c) => [c.name, c.score])).toEqual([
			['Thrall', 3250],
			['Jaina', 2900],
			['Khadgar', null]
		]);
		expect(second).toMatchObject({ main: { name: 'Sylvanas' }, scores: [2401], characters: 1 });
	});

	it('names nobody by anything but a character', () => {
		const players = buildGuildPlayers(profilesOf([thrall, sylvanas]), { roster, viewerId: 'u2' });
		expect(JSON.stringify(players)).not.toMatch(/u1|u2|battletag|#\d/i);
	});

	it('keeps a main that is in another guild', () => {
		const picked = { mainCharacter: 'eu:draenor:velen' };
		const [player] = buildGuildPlayers(
			profilesOf([thrall, jaina, velen].map((c) => ({ ...c, preferences: picked }))),
			{ roster }
		);
		expect(player.main).toMatchObject({ name: 'Velen', href: '/character/eu/draenor/velen' });
		expect(player.here.map((c) => c.name)).toEqual(['Thrall', 'Jaina']);
	});

	it('leaves hidden characters out of everything', () => {
		const [player] = buildGuildPlayers(
			profilesOf([thrall, jaina, velen], new Set(['eu:tarren-mill:thrall', 'eu:draenor:velen'])),
			{ roster }
		);
		expect(player.main.name).toBe('Jaina');
		expect(player.scores).toEqual([2900]);
		expect(player.characters).toBe(1);
		expect(player.here.map((c) => c.name)).toEqual(['Jaina']);
	});

	it('leaves out an account whose characters here are all hidden', () => {
		const players = buildGuildPlayers(
			profilesOf([thrall, velen, sylvanas], new Set(['eu:tarren-mill:thrall'])),
			{ roster }
		);
		expect(mains(players)).toEqual(['Sylvanas']);
	});

	it('leaves out a private profile, also for its own player', () => {
		const hide = { publicProfile: false };
		const players = buildGuildPlayers(
			profilesOf([{ ...thrall, preferences: hide }, { ...jaina, preferences: hide }, sylvanas]),
			{ roster, viewerId: 'u1' }
		);
		expect(mains(players)).toEqual(['Sylvanas']);
	});

	it('marks the account of the viewer, and nobody without one', () => {
		const mine = (viewerId?: string | null) =>
			buildGuildPlayers(profilesOf([thrall, sylvanas]), { roster, viewerId }).map((p) => [
				p.main.name,
				p.you
			]);
		expect(mine('u2')).toEqual([
			['Thrall', false],
			['Sylvanas', true]
		]);
		for (const nobody of [undefined, null, '', 'u9']) {
			expect(mine(nobody).map(([, you]) => you)).toEqual([false, false]);
		}
	});

	it('marks a supporter by any character the profile shows', () => {
		const supporters = new Set(['eu:draenor:velen']);
		const players = buildGuildPlayers(profilesOf([thrall, velen, sylvanas]), {
			roster,
			supporters
		});
		expect(players.map((p) => [p.main.name, p.supporter])).toEqual([
			['Thrall', true],
			['Sylvanas', false]
		]);
		const hiddenBadge = buildGuildPlayers(
			profilesOf([thrall, velen], new Set(['eu:draenor:velen'])),
			{ roster, supporters }
		);
		expect(hiddenBadge[0].supporter).toBe(false);
	});

	it('puts players with more characters here first, then the higher score', () => {
		const order = buildGuildPlayers(profilesOf([sylvanas, nathanos, thrall]), {
			roster: new Set([...roster, 'eu:tarren-mill:nathanos'])
		});
		expect(mains(order)).toEqual(['Sylvanas', 'Thrall']);
		expect(mains(buildGuildPlayers(profilesOf([sylvanas, thrall]), { roster }))).toEqual([
			'Thrall',
			'Sylvanas'
		]);
	});

	it('gives every player another main, so a page can tell them apart by it', () => {
		// Both accounts list Thrall: it counts for one of them only.
		const players = buildGuildPlayers(
			profilesOf([thrall, jaina, row({ userId: 'u2' }), sylvanas]),
			{ roster }
		);
		const keys = players.map((p) => p.main.key);
		expect(new Set(keys).size).toBe(keys.length);
	});

	it('is empty without profiles', () => {
		expect(buildGuildPlayers([], { roster })).toEqual([]);
	});
});

describe('privateOnRoster', () => {
	const hide = { publicProfile: false };
	const profiles = profilesOf([
		{ ...thrall, preferences: hide },
		{ ...velen, preferences: hide },
		sylvanas
	]);

	it('is true for a private account with a character on the roster', () => {
		expect(privateOnRoster(profiles, roster, 'u1')).toBe(true);
	});

	it('is false for anyone else', () => {
		// Listed, not signed in, unknown.
		for (const userId of ['u2', null, undefined, '', 'u9']) {
			expect(privateOnRoster(profiles, roster, userId), String(userId)).toBe(false);
		}
	});

	it('is false when none of their characters is on this roster', () => {
		expect(privateOnRoster(profiles, new Set(['eu:tarren-mill:sylvanas']), 'u1')).toBe(false);
		// A hidden character is not on a guild's page either way.
		const hiddenHere = profilesOf(
			[
				{ ...thrall, preferences: hide },
				{ ...velen, preferences: hide }
			],
			new Set(['eu:tarren-mill:thrall'])
		);
		expect(privateOnRoster(hiddenHere, roster, 'u1')).toBe(false);
	});
});
