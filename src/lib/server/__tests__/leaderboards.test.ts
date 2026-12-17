import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/auth/blizzardTokenCache', () => ({
	getOrRefreshBlizzardAccessToken: vi.fn(async () => 'token')
}));

import {
	blizzardReader,
	fetchLeaderboardDungeons,
	fetchLeaderboardRuns,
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

	it('reads the dungeon boards of a realm, then one board for the period', async () => {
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
		expect(await fetchLeaderboardDungeons(get, 1403)).toEqual([375, 376]);
		const runs = await fetchLeaderboardRuns(get, 1403, 375, 1032);
		expect(get).toHaveBeenCalledWith(
			'/data/wow/connected-realm/1403/mythic-leaderboard/375/period/1032'
		);
		expect(runs).toHaveLength(1);
		expect(runs[0].dungeonId).toBe(375);
		expect(await fetchLeaderboardRuns(get, 1403, 376, 1032)).toEqual([]);
	});
});

describe('blizzardReader', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	/** A response whose body records whether it was cancelled. */
	function tracked(status: number, text = '{}') {
		const state = { cancelled: false };
		const body = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new TextEncoder().encode(text));
			},
			cancel() {
				state.cancelled = true;
			}
		});
		return { response: new Response(body, { status }), state };
	}

	it('reads the JSON of a found path', async () => {
		const fetchMock = vi.fn(async (_url: string) => new Response('{"id":7}', { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);
		const get = blizzardReader('eu', 'profile');
		expect(await get('/profile/wow/guild/some-realm/some-guild')).toEqual({ id: 7 });
		expect(String(fetchMock.mock.calls[0][0])).toContain('namespace=profile-eu');
	});

	it('answers null on a 404 and drops the unread body', async () => {
		const { response, state } = tracked(404);
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => response)
		);
		expect(await blizzardReader('eu', 'profile')('/profile/wow/character/x/y')).toBeNull();
		expect(state.cancelled).toBe(true);
	});

	it('throws on other errors and drops the body', async () => {
		const { response, state } = tracked(500);
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => response)
		);
		await expect(blizzardReader('eu', 'dynamic')('/data/wow/x')).rejects.toThrow('Blizzard 500');
		expect(state.cancelled).toBe(true);
	});

	it('does not retry a 429 when asked for no retries', async () => {
		const fetchMock = vi.fn(async () => new Response('', { status: 429 }));
		vi.stubGlobal('fetch', fetchMock);
		await expect(
			blizzardReader('eu', 'profile', { maxRetries: 0 })('/profile/wow/x')
		).rejects.toThrow('Blizzard 429');
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});
});
