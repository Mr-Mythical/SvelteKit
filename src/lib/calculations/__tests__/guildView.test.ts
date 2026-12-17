import { describe, expect, it } from 'vitest';
import { buildGuildView, guildKeyFrom, guildPath, type GuildMemberData } from '../guildView';
import { scoreFormula } from '../keystoneCalculations';

const now = new Date('2026-12-07T12:00:00Z');
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000);
// EU resets on Wednesday 04:00 UTC.
const reset = new Date('2026-12-02T04:00:00Z');
const opts = { now, minLevel: 90, weekStart: reset, freshMs: 12 * 3600_000, retryMs: 30 * 60_000 };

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

	it('accepts the EU realms whose slugs keep their accents', () => {
		expect(guildKeyFrom('eu', 'Chants éternels', 'Velvet Lanterns')).toEqual({
			region: 'eu',
			realm: 'chants-éternels',
			slug: 'velvet-lanterns'
		});
		expect(guildKeyFrom('eu', 'festung-der-stürme', 'stormwatch')?.realm).toBe(
			'festung-der-stürme'
		);
		expect(guildKeyFrom('eu', 'Chants e\u0301ternels', 'Velvet Lanterns')?.realm).toBe(
			'chants-éternels'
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
				week: { baselineScore: 2400, baselineAt: reset, endScore: 2500 }
			}),
			member('Sylvanas', {
				score: 2450,
				lookedUpAt: hoursAgo(1),
				attemptedAt: hoursAgo(1),
				// First checked on Friday, after already playing this week.
				week: { baselineScore: 2410, baselineAt: hoursAgo(70), endScore: 2450 }
			}),
			member('Jaina', {
				score: 2600,
				lookedUpAt: hoursAgo(20),
				attemptedAt: hoursAgo(20),
				week: { baselineScore: 2600, baselineAt: hoursAgo(5), endScore: 2600 }
			}),
			member('Velen', { score: 0, lookedUpAt: hoursAgo(2), attemptedAt: hoursAgo(2) }),
			// Lookup failed ten minutes ago: not "no score", and not due yet.
			member('Illidan', { attemptedAt: hoursAgo(1 / 6) }),
			member('Anduin'),
			member('Lowbie', { level: 40 })
		],
		opts
	);

	it('counts members and how many are up to date', () => {
		expect(view.memberCount).toBe(7);
		expect(view.maxLevelCount).toBe(6);
		expect(view.checkedCount).toBe(3);
		// Jaina (old) and Anduin (never looked up).
		expect(view.pendingCount).toBe(2);
	});

	it('ranks scored members and keeps the checked unscored ones apart', () => {
		expect(view.leaderboard.map((e) => e.displayName)).toEqual(['Jaina', 'Thrall', 'Sylvanas']);
		expect(view.leaderboard[1]).toMatchObject({
			key: 'eu:tarren-mill:thrall',
			href: '/character/eu/tarren-mill/thrall',
			weekGain: 100,
			gainSince: null,
			bestTimed: 12
		});
		expect(view.leaderboard[0].weekGain).toBeNull();
		expect(view.unscored.map((u) => u.displayName)).toEqual(['Velen']);
	});

	it('lists only real gains, marking the ones that count from a later first check', () => {
		expect(view.gainers.map((g) => [g.displayName, g.gainSince])).toEqual([
			['Thrall', null],
			['Sylvanas', hoursAgo(70)]
		]);
	});

	it('leaves out gains that would show as +0', () => {
		const small = buildGuildView(
			'eu',
			[
				member('Mossbeard', {
					score: 2400.4,
					lookedUpAt: hoursAgo(1),
					attemptedAt: hoursAgo(1),
					week: { baselineScore: 2400, baselineAt: reset, endScore: 2400.4 }
				}),
				member('Fernwhistle', {
					score: 2300.5,
					lookedUpAt: hoursAgo(1),
					attemptedAt: hoursAgo(1),
					week: { baselineScore: 2300, baselineAt: reset, endScore: 2300.5 }
				})
			],
			opts
		);
		expect(small.leaderboard.find((e) => e.displayName === 'Mossbeard')?.weekGain).toBeNull();
		// 0.5 shows as +1, so it counts.
		expect(small.gainers.map((g) => [g.displayName, g.weekGain])).toEqual([['Fernwhistle', 0.5]]);
	});

	it('treats a lookup from before the reset as out of date', () => {
		const justAfter = new Date(reset.getTime() + 3600_000);
		const checkedBefore = new Date(reset.getTime() - 3600_000);
		const after = buildGuildView(
			'eu',
			[member('Thrall', { score: 2500, lookedUpAt: checkedBefore, attemptedAt: checkedBefore })],
			{ ...opts, now: justAfter }
		);
		expect(after).toMatchObject({ checkedCount: 0, pendingCount: 1 });
	});
});
