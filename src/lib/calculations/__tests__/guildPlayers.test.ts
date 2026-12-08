import { describe, expect, it } from 'vitest';
import { buildGuildPlayers, type PlayerCharacter } from '../guildPlayers';

function character(overrides: Partial<PlayerCharacter>): PlayerCharacter {
	return {
		userId: 'u1',
		battletag: 'Thrall#1234',
		mainKey: null,
		region: 'eu',
		realmSlug: 'tarren-mill',
		characterName: 'Thrall',
		className: 'Shaman',
		...overrides
	};
}

const thrall = character({});
const jaina = character({ characterName: 'Jaina', className: 'Mage' });
const velen = character({ realmSlug: 'draenor', characterName: 'Velen', className: null });
const khadgar = character({ characterName: 'Khadgar', className: 'Mage' });
const sylvanas = character({
	userId: 'u2',
	battletag: 'Windrunner#2222',
	characterName: 'Sylvanas',
	className: 'Hunter'
});
const nathanos = character({
	userId: 'u2',
	battletag: 'Windrunner#2222',
	characterName: 'Nathanos',
	className: 'Hunter'
});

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

describe('buildGuildPlayers', () => {
	it('groups the characters by account, with the ones on the roster', () => {
		const players = buildGuildPlayers([velen, khadgar, sylvanas, jaina, thrall], {
			roster,
			hidden: none,
			scores
		});
		expect(players).toHaveLength(2);
		const [first, second] = players;
		expect(first).toMatchObject({
			battletag: 'Thrall#1234',
			href: '/profile/Thrall-1234',
			// Whole scores, highest first; a character without a score has none.
			scores: [3250, 2900, 2882],
			characters: 4,
			main: null,
			supporter: false
		});
		// Velen is on the account but not in this guild.
		expect(first.here.map((c) => [c.name, c.score])).toEqual([
			['Thrall', 3250],
			['Jaina', 2900],
			['Khadgar', null]
		]);
		expect(first.here[0]).toEqual({
			key: 'eu:tarren-mill:thrall',
			name: 'Thrall',
			className: 'Shaman',
			href: '/character/eu/tarren-mill/thrall',
			score: 3250
		});
		expect(second).toMatchObject({ battletag: 'Windrunner#2222', scores: [2401], characters: 1 });
	});

	it('takes the class from the stored scores when the roster has none', () => {
		const [player] = buildGuildPlayers([thrall, velen], { roster, hidden: none, scores });
		expect(player.scores).toEqual([3250, 2882]);
		expect(player.here).toHaveLength(1);
	});

	it('leaves hidden characters out of everything', () => {
		const [player] = buildGuildPlayers([thrall, jaina, velen], {
			roster,
			hidden: new Set(['eu:tarren-mill:jaina', 'eu:draenor:velen']),
			scores
		});
		expect(player.scores).toEqual([3250]);
		expect(player.characters).toBe(1);
		expect(player.here.map((c) => c.name)).toEqual(['Thrall']);
	});

	it('leaves out an account whose characters here are all hidden', () => {
		const players = buildGuildPlayers([thrall, velen, sylvanas], {
			roster,
			hidden: new Set(['eu:tarren-mill:thrall']),
			scores
		});
		expect(players.map((p) => p.battletag)).toEqual(['Windrunner#2222']);
	});

	it('leaves out an account without a BattleTag to link', () => {
		const players = buildGuildPlayers([character({ battletag: 'Unknown' })], {
			roster,
			hidden: none,
			scores
		});
		expect(players).toEqual([]);
	});

	it('names the main the player picked, when the profile shows it', () => {
		const withMain = (mainKey: string) => [thrall, jaina, velen].map((c) => ({ ...c, mainKey }));
		const pick = (mainKey: string, hidden: ReadonlySet<string> = none) =>
			buildGuildPlayers(withMain(mainKey), { roster, hidden, scores })[0].main;
		// A main in another guild is still the player's main.
		expect(pick('eu:draenor:velen')).toMatchObject({ name: 'Velen', className: 'Priest' });
		expect(pick('EU:Tarren-Mill:Jaina')).toMatchObject({ name: 'Jaina' });
		expect(pick('eu:draenor:velen', new Set(['eu:draenor:velen']))).toBeNull();
		expect(pick('eu:draenor:somebody-else')).toBeNull();
	});

	it('marks the account of the viewer, and nobody without one', () => {
		const mine = (viewerId?: string | null) =>
			buildGuildPlayers([thrall, sylvanas], { roster, hidden: none, scores, viewerId }).map((p) => [
				p.battletag,
				p.you
			]);
		expect(mine('u2')).toEqual([
			['Thrall#1234', false],
			['Windrunner#2222', true]
		]);
		for (const nobody of [undefined, null, '', 'u9']) {
			expect(mine(nobody).map(([, you]) => you)).toEqual([false, false]);
		}
	});

	it('marks a supporter by any character the profile shows', () => {
		const supporters = new Set(['eu:draenor:velen']);
		const players = buildGuildPlayers([thrall, velen, sylvanas], {
			roster,
			hidden: none,
			scores,
			supporters
		});
		expect(players.map((p) => [p.battletag, p.supporter])).toEqual([
			['Thrall#1234', true],
			['Windrunner#2222', false]
		]);
		const hiddenBadge = buildGuildPlayers([thrall, velen], {
			roster,
			hidden: new Set(['eu:draenor:velen']),
			scores,
			supporters
		});
		expect(hiddenBadge[0].supporter).toBe(false);
	});

	it('puts players with more characters here first, then the higher score', () => {
		const order = buildGuildPlayers([sylvanas, nathanos, thrall], {
			roster: new Set([...roster, 'eu:tarren-mill:nathanos']),
			hidden: none,
			scores
		}).map((p) => p.battletag);
		expect(order).toEqual(['Windrunner#2222', 'Thrall#1234']);
		const tie = buildGuildPlayers([sylvanas, thrall], { roster, hidden: none, scores });
		expect(tie.map((p) => p.battletag)).toEqual(['Thrall#1234', 'Windrunner#2222']);
	});

	it('is empty without characters', () => {
		expect(buildGuildPlayers([], { roster, hidden: none, scores })).toEqual([]);
	});
});
