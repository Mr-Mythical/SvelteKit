import { describe, expect, it } from 'vitest';
import { gradientBar, gradientScore } from '../gradient';
import {
	LEADERBOARD_SIZE,
	rankProfiles,
	stillPublic,
	type LeaderboardCharacterRow
} from '../gradientLeaderboard';
import type { ScoreTiers } from '../scoreColor';

const tiers: ScoreTiers = [
	[4350, 'ff8000'],
	[3700, 'a335ee'],
	[3000, '0070dd'],
	[2200, '1eff00'],
	[200, 'ffffff']
];
const bar = gradientBar(tiers)!;
const READ = new Date('2026-12-01T10:00:00Z');

function row(
	userId: string,
	name: string,
	score: number | null,
	changes: Partial<LeaderboardCharacterRow> = {}
): LeaderboardCharacterRow {
	return {
		userId,
		preferences: {},
		fetchedAt: READ,
		region: 'eu',
		realmSlug: 'tarren-mill',
		characterName: name,
		className: 'Mage',
		level: 90,
		score,
		knownClass: null,
		...changes
	};
}

const none = new Set<string>();

describe('rankProfiles', () => {
	it('ranks accounts by the gradient of their characters, under the main', () => {
		const rows = [
			row('a', 'Thrall', 3300),
			row('a', 'Jaina', 2500),
			row('b', 'Anduin', 3400),
			row('c', 'Sylvanas', 3200),
			row('c', 'Velen', 2700),
			row('c', 'Khadgar', 2200)
		];
		const ranked = rankProfiles(rows, none, bar);
		expect(ranked.map((r) => r.main.name)).toEqual(['Sylvanas', 'Thrall', 'Anduin']);
		expect(ranked[0]).toEqual({
			userId: 'c',
			main: {
				region: 'eu',
				realm: 'tarren-mill',
				keyName: 'sylvanas',
				name: 'Sylvanas',
				className: 'Mage'
			},
			scores: [3200, 2700, 2200],
			gradient: gradientScore(bar, [3200, 2700, 2200])
		});
	});

	it('uses the main the player picked', () => {
		const rows = [
			row('a', 'Thrall', 3300, { preferences: { mainCharacter: 'eu:tarren-mill:jaina' } }),
			row('a', 'Jaina', 2500, { preferences: { mainCharacter: 'eu:tarren-mill:jaina' } })
		];
		expect(rankProfiles(rows, none, bar)[0].main.name).toBe('Jaina');
	});

	it('never ranks a private profile', () => {
		const rows = [
			row('a', 'Thrall', 3300, { preferences: { publicProfile: false } }),
			row('b', 'Anduin', 2000)
		];
		expect(rankProfiles(rows, none, bar).map((r) => r.userId)).toEqual(['b']);
	});

	it('leaves hidden characters out of the gradient and the main', () => {
		const rows = [row('a', 'Thrall', 3300), row('a', 'Jaina', 2500)];
		const ranked = rankProfiles(rows, new Set(['eu:tarren-mill:thrall']), bar);
		expect(ranked[0].main.name).toBe('Jaina');
		expect(ranked[0].scores).toEqual([2500]);
	});

	it('leaves out accounts without a score', () => {
		const rows = [row('a', 'Thrall', null), row('a', 'Jaina', 0), row('b', 'Anduin', 1900)];
		expect(rankProfiles(rows, none, bar).map((r) => r.userId)).toEqual(['b']);
	});

	it('counts a character two accounts list for the one read last', () => {
		const rows = [
			row('old', 'Thrall', 3300, { fetchedAt: new Date('2026-11-01T00:00:00Z') }),
			row('old', 'Jaina', 2000, { fetchedAt: new Date('2026-11-01T00:00:00Z') }),
			row('new', 'Thrall', 3300)
		];
		const ranked = rankProfiles(rows, none, bar);
		expect(ranked.find((r) => r.userId === 'new')?.scores).toEqual([3300]);
		expect(ranked.find((r) => r.userId === 'old')?.scores).toEqual([2000]);
	});

	it('takes the class from the site when the account list has none', () => {
		const rows = [row('a', 'Thrall', 3300, { className: null, knownClass: 'Shaman' })];
		expect(rankProfiles(rows, none, bar)[0].main.className).toBe('Shaman');
	});

	it('keeps the highest LEADERBOARD_SIZE accounts', () => {
		const rows = Array.from({ length: LEADERBOARD_SIZE + 5 }, (_, i) =>
			row(`u${i}`, `Char${i}`, 1000 + i * 20)
		);
		const ranked = rankProfiles(rows, none, bar);
		expect(ranked).toHaveLength(LEADERBOARD_SIZE);
		expect(ranked[0].main.name).toBe(`Char${LEADERBOARD_SIZE + 4}`);
		for (let i = 1; i < ranked.length; i++) {
			expect(ranked[i - 1].gradient).toBeGreaterThanOrEqual(ranked[i].gradient);
		}
	});
});

describe('stillPublic', () => {
	it('shows an entry while its profile exists and is public', () => {
		expect(stillPublic({}, true)).toBe(true);
		expect(stillPublic({ publicProfile: false }, true)).toBe(false);
		expect(stillPublic(null, false)).toBe(false);
	});
});
