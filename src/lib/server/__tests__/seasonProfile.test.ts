import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	clearSeasonCache,
	currentSeasonId,
	lookupSeasonProfile,
	parseSeasonProfile,
	siteDungeonName
} from '../seasonProfile';

const run = (dungeon: string, level: number, timed: boolean, rating: number) => ({
	dungeon: { name: dungeon, id: 1 },
	keystone_level: level,
	is_completed_within_time: timed,
	mythic_rating: { rating }
});

beforeEach(() => clearSeasonCache());

describe('parseSeasonProfile', () => {
	it('reads the score and the best run per dungeon under the site names', () => {
		const profile = parseSeasonProfile({
			mythic_rating: { rating: 612.34 },
			best_runs: [
				run('Altar of Fangs', 12, true, 300.04),
				run('KINGS REST', 10, false, 200),
				run('Altar of Fangs', 11, true, 280),
				{ keystone_level: 5 }
			]
		});
		expect(profile).toEqual({
			score: 612.3,
			runs: [
				{ dungeon: 'Altar of Fangs', mythic_level: 12, num_keystone_upgrades: 1, score: 300 },
				{ dungeon: "Kings' Rest", mythic_level: 10, num_keystone_upgrades: 0, score: 200 }
			]
		});
	});

	it('adds up the runs when the season rating is missing', () => {
		expect(parseSeasonProfile({ best_runs: [run('Murder Row', 9, true, 250.5)] })?.score).toBe(
			250.5
		);
		expect(parseSeasonProfile(null)).toBeNull();
	});

	it('keeps unknown dungeon names as they are', () => {
		expect(siteDungeonName('A New Dungeon')).toBe('A New Dungeon');
		expect(siteDungeonName('the blinding vale')).toBe('The Blinding Vale');
	});
});

describe('season lookups', () => {
	it('caches the current season per region for an hour', async () => {
		const get = vi.fn(async () => ({ current_season: { id: 17 } }));
		expect(await currentSeasonId('eu', get, 0)).toBe(17);
		expect(await currentSeasonId('eu', get, 30 * 60 * 1000)).toBe(17);
		expect(get).toHaveBeenCalledTimes(1);
		expect(await currentSeasonId('eu', get, 61 * 60 * 1000)).toBe(17);
		expect(get).toHaveBeenCalledTimes(2);
	});

	it('tells "no profile" apart from a failed request', async () => {
		const ok = vi.fn(async () => ({ mythic_rating: { rating: 100 }, best_runs: [] }));
		expect(await lookupSeasonProfile(ok, 'tarren-mill', 'Thrall', 17)).toEqual({
			status: 'ok',
			profile: { score: 100, runs: [] }
		});
		expect(ok).toHaveBeenCalledWith(
			'/profile/wow/character/tarren-mill/thrall/mythic-keystone-profile/season/17'
		);
		expect(await lookupSeasonProfile(async () => null, 'r', 'n', 17)).toEqual({ status: 'none' });
		expect(
			await lookupSeasonProfile(
				async () => {
					throw new Error('429');
				},
				'r',
				'n',
				17
			)
		).toEqual({ status: 'error' });
	});
});
