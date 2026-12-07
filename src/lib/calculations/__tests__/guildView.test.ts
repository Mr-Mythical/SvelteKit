import { describe, expect, it } from 'vitest';
import { buildGuildView, guildKeyFrom, guildPath, type GuildMemberData } from '../guildView';
import { scoreFormula } from '../keystoneCalculations';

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

	it('lists only real gains', () => {
		expect(view.gainers.map((g) => g.displayName)).toEqual(['Thrall']);
	});
});
