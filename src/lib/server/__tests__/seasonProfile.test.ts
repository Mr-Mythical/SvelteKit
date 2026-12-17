import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	clearSeasonCache,
	currentSeason,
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
			],
			name: null,
			className: null
		});
	});

	it('reads when each run was timed and the character’s spec in it', () => {
		const member = (name: string, realm: string, specId: number) => ({
			character: { name, realm: { slug: realm } },
			specialization: { id: specId, name: 'x' }
		});
		const profile = parseSeasonProfile({
			character: { name: 'Thrall', realm: { slug: 'tarren-mill' } },
			mythic_rating: { rating: 500, color: { r: 255, g: 128, b: 0, a: 1 } },
			best_runs: [
				{
					...run('Altar of Fangs', 12, true, 300),
					// Id 588 has a 30 minute timer: 17 minutes is within 60%, so +3.
					dungeon: { name: 'Altar of Fangs', id: 588 },
					duration: 17 * 60 * 1000,
					completed_timestamp: Date.UTC(2026, 11, 3, 20),
					members: [member('Jaina', 'tarren-mill', 64), member('Thrall', 'tarren-mill', 262)]
				},
				{
					...run('Murder Row', 10, true, 200),
					duration: 33 * 60 * 1000,
					members: [member('Thrall', 'draenor', 263), member('THRALL', 'tarren-mill', 263)]
				}
			]
		});
		expect(profile).toMatchObject({
			name: 'Thrall',
			className: 'Shaman',
			runs: [
				{
					dungeon: 'Altar of Fangs',
					num_keystone_upgrades: 3,
					completedAt: '2026-12-03T20:00:00.000Z',
					specId: 262
				},
				// Same name on another realm is someone else.
				{ dungeon: 'Murder Row', num_keystone_upgrades: 1, specId: 263 }
			]
		});
		expect(profile?.runs[1].completedAt).toBeUndefined();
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
	it('caches the current season and its start per region for an hour', async () => {
		const get = vi.fn(async (path: string) =>
			path.endsWith('/index')
				? { current_season: { id: 17 } }
				: { start_timestamp: 1_790_000_000_000 }
		);
		expect(await currentSeason('eu', get, 0)).toEqual({
			id: 17,
			startsAt: new Date(1_790_000_000_000)
		});
		expect(get).toHaveBeenCalledWith('/data/wow/mythic-keystone/season/17');
		expect((await currentSeason('eu', get, 30 * 60 * 1000))?.id).toBe(17);
		expect(get).toHaveBeenCalledTimes(2);
		expect((await currentSeason('eu', get, 61 * 60 * 1000))?.id).toBe(17);
		expect(get).toHaveBeenCalledTimes(4);
	});

	it('reads the season once for callers that ask together', async () => {
		const get = vi.fn(async (path: string) =>
			path.endsWith('/index') ? { current_season: { id: 17 } } : { start_timestamp: 1 }
		);
		const seasons = await Promise.all(Array.from({ length: 5 }, () => currentSeason('eu', get, 0)));
		expect(seasons.every((s) => s?.id === 17)).toBe(true);
		expect(get).toHaveBeenCalledTimes(2);
	});

	it('shares a failed read with the callers waiting on it, then tries again', async () => {
		const failing = vi.fn(async () => {
			throw new Error('503');
		});
		const tries = await Promise.allSettled([
			currentSeason('kr', failing, 0),
			currentSeason('kr', failing, 0)
		]);
		expect(tries.map((t) => t.status)).toEqual(['rejected', 'rejected']);
		expect(failing).toHaveBeenCalledTimes(1);
		await expect(currentSeason('kr', failing, 0)).rejects.toThrow('503');
		expect(failing).toHaveBeenCalledTimes(2);
	});

	it('leaves the start unknown when the season can’t be read', async () => {
		const get = vi.fn(async (path: string) => {
			if (path.endsWith('/index')) return { current_season: { id: 17 } };
			throw new Error('503');
		});
		expect(await currentSeason('us', get, 0)).toEqual({ id: 17, startsAt: null });
	});

	it('tells "no profile" apart from a failed request', async () => {
		const ok = vi.fn(async () => ({ mythic_rating: { rating: 100 }, best_runs: [] }));
		expect(await lookupSeasonProfile(ok, 'tarren-mill', 'Thrall', 17)).toEqual({
			status: 'ok',
			profile: { score: 100, runs: [], name: null, className: null }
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
