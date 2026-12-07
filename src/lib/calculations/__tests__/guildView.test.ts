import { describe, expect, it } from 'vitest';
import {
	buildGuildView,
	guildKeyFrom,
	guildKeysAtLevel,
	guildPath,
	suggestGuildLevel,
	teamLinkFor,
	usualLevel,
	type GuildMemberData
} from '../guildView';
import { scoreFormula } from '../keystoneCalculations';
import { dungeons } from '$lib/types/dungeons';

const now = new Date('2026-12-07T12:00:00Z');
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000);

function member(name: string, overrides: Partial<GuildMemberData> = {}): GuildMemberData {
	return {
		realm: 'tarren-mill',
		name: name.toLowerCase(),
		displayName: name,
		className: 'Mage',
		specName: null,
		level: 90,
		rank: 3,
		score: null,
		runs: null,
		lookedUpAt: null,
		attemptedAt: null,
		week: null,
		...overrides
	};
}

const run = (dungeon: string, level: number, timed = true) => ({
	dungeon,
	mythic_level: level,
	num_keystone_upgrades: timed ? 1 : 0,
	score: scoreFormula(level, timed ? 1 : 0)
});

describe('guild keys', () => {
	it('normalises URL parts and typed names, and rejects nonsense', () => {
		const key = { region: 'eu', realm: 'tarren-mill', slug: 'pugs-anonymous' };
		expect(guildKeyFrom('EU', 'Tarren Mill', 'Pugs Anonymous')).toEqual(key);
		expect(guildKeyFrom('xx', 'a', 'bb')).toBeNull();
		expect(guildKeyFrom('eu', 'tarren-mill', 'x')).toBeNull();
		expect(guildKeyFrom('eu', 'tarren-mill', 'a/b')).toBeNull();
		expect(guildPath(key)).toBe('/guild/eu/tarren-mill/pugs-anonymous');
		expect(guildPath({ region: 'eu', realm: 'draenor', slug: 'écho' })).toBe(
			`/guild/eu/draenor/${encodeURIComponent('écho')}`
		);
	});
});

describe('buildGuildView', () => {
	const view = buildGuildView(
		'eu',
		[
			member('Thrall', {
				score: 2500,
				runs: [run('Altar of Fangs', 12), run('Murder Row', 14, false)],
				lookedUpAt: hoursAgo(1),
				attemptedAt: hoursAgo(1),
				week: { baselineScore: 2400, baselineAt: hoursAgo(30), endScore: 2500 }
			}),
			member('Jaina', {
				score: 2600,
				lookedUpAt: hoursAgo(20),
				attemptedAt: hoursAgo(20),
				week: { baselineScore: 2600, baselineAt: hoursAgo(5), endScore: 2600 }
			}),
			member('Velen', { score: 0, lookedUpAt: hoursAgo(2), attemptedAt: hoursAgo(2) }),
			// Lookup failed an hour ago: not "no score", and not due yet.
			member('Illidan', { attemptedAt: hoursAgo(1) }),
			member('Anduin'),
			member('Lowbie', { level: 40 })
		],
		{ now, minLevel: 90, freshMs: 12 * 3600_000 }
	);

	it('counts members and how many are up to date', () => {
		expect(view.memberCount).toBe(6);
		expect(view.maxLevelCount).toBe(5);
		expect(view.checkedCount).toBe(2);
		// Jaina (old) and Anduin (never looked up).
		expect(view.pendingCount).toBe(2);
	});

	it('ranks scored members and keeps the checked unscored ones apart', () => {
		expect(view.leaderboard.map((e) => e.displayName)).toEqual(['Jaina', 'Thrall']);
		expect(view.leaderboard[1]).toMatchObject({
			key: 'eu:tarren-mill:thrall',
			href: '/character/eu/tarren-mill/thrall',
			weekGain: 100,
			bestTimed: 12
		});
		expect(view.leaderboard[0].weekGain).toBeNull();
		expect(view.unscored.map((u) => u.displayName)).toEqual(['Velen']);
	});

	it('lists only real gains and compact runs for the key plan', () => {
		expect(view.gainers.map((g) => g.displayName)).toEqual(['Thrall']);
		expect(view.players).toHaveLength(1);
		const altar = dungeons.findIndex((d) => d.value === 'Altar of Fangs');
		expect(view.players[0].levels[altar]).toBe(12);
		expect(view.players[0].scores[altar]).toBe(scoreFormula(12, 1));
	});
});

describe('guild key plan', () => {
	const player = (name: string, level: number, skip: string[] = []) => {
		const levels = dungeons.map((d) => (skip.includes(d.value) ? 0 : level));
		return {
			key: `eu:r:${name}`,
			href: `/character/eu/r/${name}`,
			displayName: name,
			className: null,
			levels,
			scores: levels.map((l) => (l ? scoreFormula(l, 1) : 0))
		};
	};

	it('suggests one above the typical usual key', () => {
		const players = [player('a', 10), player('b', 12), player('c', 14)];
		expect(usualLevel(players[1])).toBe(12);
		expect(suggestGuildLevel(players)).toBe(13);
		expect(suggestGuildLevel([])).toBe(2);
	});

	it('ranks dungeons by how many members in reach gain', () => {
		const players = [
			player('a', 12, ['Murder Row']),
			player('b', 12, ['Murder Row']),
			player('c', 12),
			// Far below the key: left out.
			player('d', 6)
		];
		const rows = guildKeysAtLevel(players, 13);
		expect(rows[0].gainers).toHaveLength(3);
		expect(rows[0].dungeon).toBe('Murder Row');
		expect(rows[0].gainers.map((g) => g.key).slice(0, 2)).toEqual(['eu:r:a', 'eu:r:b']);
		expect(rows.every((r) => !r.gainers.some((g) => g.key === 'eu:r:d'))).toBe(true);
		expect(teamLinkFor(rows[0], 13)).toBe('/team?m=eu%3Ar%3Aa&m=eu%3Ar%3Ab&m=eu%3Ar%3Ac&level=13');
	});
});
