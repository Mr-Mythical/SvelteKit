import { describe, expect, it, vi } from 'vitest';
import {
	fetchRealmRuns,
	parseConnectedRealmIds,
	parseCurrentPeriod,
	parseLeaderboard
} from '../leaderboards';

const member = (name: string, slug: string, specId: number | null) => ({
	profile: { name, id: 1, realm: { id: 1, slug } },
	faction: { type: 'HORDE' },
	...(specId === null ? {} : { specialization: { id: specId } })
});

describe('leaderboard parsing', () => {
	it('reads connected realm ids from hrefs', () => {
		expect(
			parseConnectedRealmIds({
				connected_realms: [
					{
						href: 'https://eu.api.blizzard.com/data/wow/connected-realm/1403?namespace=dynamic-eu'
					},
					{ href: 'https://eu.api.blizzard.com/data/wow/connected-realm/509?namespace=dynamic-eu' },
					{ href: 'nonsense' }
				]
			})
		).toEqual([509, 1403]);
		expect(parseConnectedRealmIds(null)).toEqual([]);
	});

	it('reads the current period', () => {
		expect(parseCurrentPeriod({ current_period: { id: 1032 } })).toBe(1032);
		expect(parseCurrentPeriod({})).toBeNull();
	});

	it('keeps complete runs and their members', () => {
		const runs = parseLeaderboard(
			{
				leading_groups: [
					{
						ranking: 1,
						duration: 1534000.4,
						completed_timestamp: 1796000000000,
						keystone_level: 18,
						members: [
							member('Thrall', 'tarren-mill', 63),
							member('Jaina', 'draenor', null),
							{ profile: { name: 'Broken' } }
						]
					},
					{ ranking: 2, keystone_level: 17, members: [member('X', 'y', 62)] }
				]
			},
			375
		);
		expect(runs).toEqual([
			{
				dungeonId: 375,
				keystoneLevel: 18,
				durationMs: 1534000,
				completedAt: new Date(1796000000000),
				members: [
					{ name: 'Thrall', realmSlug: 'tarren-mill', specId: 63 },
					{ name: 'Jaina', realmSlug: 'draenor', specId: null }
				]
			}
		]);
	});

	it('reads every dungeon board of a realm for the period', async () => {
		const get = vi.fn(async (path: string) => {
			if (path.endsWith('/mythic-leaderboard/index')) {
				return { current_leaderboards: [{ id: 375 }, { id: 376 }] };
			}
			if (path.includes('/376/')) return null;
			return {
				leading_groups: [
					{
						duration: 1,
						completed_timestamp: 2,
						keystone_level: 10,
						members: [member('A', 'b', 62)]
					}
				]
			};
		});
		const runs = await fetchRealmRuns(get, 1403, 1032);
		expect(get).toHaveBeenCalledWith(
			'/data/wow/connected-realm/1403/mythic-leaderboard/375/period/1032'
		);
		expect(runs).toHaveLength(1);
		expect(runs[0].dungeonId).toBe(375);
	});
});
