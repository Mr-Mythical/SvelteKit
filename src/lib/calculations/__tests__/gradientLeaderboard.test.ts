import { describe, expect, it } from 'vitest';
import { gradientBar, gradientScore } from '../gradient';
import { orderLeaderboard, stillPublic, type RankedProfile } from '../gradientLeaderboard';
import type { ScoreTiers } from '../scoreColor';

const tiers: ScoreTiers = [
	[4350, 'ff8000'],
	[3700, 'a335ee'],
	[3000, '0070dd'],
	[2200, '1eff00'],
	[200, 'ffffff']
];
const bar = gradientBar(tiers)!;

function profile(userId: string, name: string, scores: number[], gradient = 0): RankedProfile {
	return {
		userId,
		main: {
			region: 'eu',
			realm: 'tarren-mill',
			keyName: name.toLowerCase(),
			name,
			className: null
		},
		characters: scores.map((score, i) => ({
			region: 'eu',
			realm: 'tarren-mill',
			name: `${name.toLowerCase()}${i}`,
			score
		})),
		gradient
	};
}

describe('orderLeaderboard', () => {
	it('works each gradient out from the characters and puts the highest first', () => {
		const ordered = orderLeaderboard(
			[
				profile('a', 'Thrall', [3300, 2500], 0.9),
				profile('b', 'Anduin', [3400]),
				profile('c', 'Sylvanas', [3200, 2700, 2200])
			],
			bar
		);
		expect(ordered.map((p) => p.main.name)).toEqual(['Sylvanas', 'Thrall', 'Anduin']);
		expect(ordered[0].gradient).toBe(gradientScore(bar, [3200, 2700, 2200]));
		expect(ordered[1].gradient).toBe(gradientScore(bar, [3300, 2500]));
	});

	it('puts the higher scores first on an equal gradient, then orders by name', () => {
		// Above the top colour every score lights the same stretch.
		const ordered = orderLeaderboard(
			[
				profile('a', 'Thrall', [4400]),
				profile('b', 'Anduin', [4500]),
				profile('c', 'Baine', [4400])
			],
			bar
		);
		expect(ordered.map((p) => p.main.name)).toEqual(['Anduin', 'Baine', 'Thrall']);
	});

	it('keeps the stored gradients without a bar', () => {
		const ordered = orderLeaderboard(
			[profile('a', 'Thrall', [3300], 0.2), profile('b', 'Anduin', [2000], 0.4)],
			null
		);
		expect(ordered.map((p) => [p.main.name, p.gradient])).toEqual([
			['Anduin', 0.4],
			['Thrall', 0.2]
		]);
	});

	it('does not change the list it is given', () => {
		const list = [profile('a', 'Thrall', [2000], 0), profile('b', 'Anduin', [3000], 0)];
		orderLeaderboard(list, bar);
		expect(list.map((p) => [p.main.name, p.gradient])).toEqual([
			['Thrall', 0],
			['Anduin', 0]
		]);
	});
});

describe('stillPublic', () => {
	it('shows an entry while its profile exists and is public', () => {
		expect(stillPublic({}, true)).toBe(true);
		expect(stillPublic({ publicProfile: false }, true)).toBe(false);
		expect(stillPublic(null, false)).toBe(false);
	});
});
