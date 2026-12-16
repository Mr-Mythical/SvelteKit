import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const http = vi.hoisted(() => ({ fetchWithRateLimit: vi.fn() }));
vi.mock('$lib/server/scoreSources', () => http);
vi.mock('$lib/server/logger', () => ({ logServerError: vi.fn() }));

import {
	getRegionTitle,
	getScoreTiers,
	getScoreTiersWithin,
	getSeasonCutoffs,
	getWeekAffixes,
	resetRaiderioSeasonCache,
	RAIDERIO_RETRY_AFTER_MS
} from '../raiderioSeason';
import { memoryCacheDelete } from '../memoryCache';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-07T10:07:42Z');

function cutoffsJson(title: number) {
	return {
		cutoffs: {
			updatedAt: 'Mon Dec 07 2026 10:07:42 GMT+0000 (Coordinated Universal Time)',
			p999: {
				all: { quantileMinValue: title, quantilePopulationCount: 748, totalPopulationCount: 746708 }
			},
			graphData: {
				p999: {
					data: Array.from({ length: 14 }, (_, i) => ({
						x: NOW - i * DAY,
						y: title - i,
						total: 748
					}))
				}
			}
		}
	};
}

const staticJson = {
	seasons: [
		{
			slug: 'season-mn-2',
			name: 'MN Season 2',
			starts: { eu: '2026-08-19T04:00:00Z' },
			ends: { eu: '2026-12-21T04:00:00Z' },
			dungeons: []
		}
	]
};

function respond(body: unknown, status = 200) {
	return Promise.resolve(new Response(JSON.stringify(body), { status }));
}

function route(handlers: Record<string, () => Promise<Response>>) {
	http.fetchWithRateLimit.mockImplementation((url: string) => {
		const match = Object.keys(handlers).find((part) => url.includes(part));
		return match ? handlers[match]() : respond({}, 404);
	});
}

const fetchedUrls = () => http.fetchWithRateLimit.mock.calls.map(([url]) => String(url));

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(NOW);
	http.fetchWithRateLimit.mockReset();
	resetRaiderioSeasonCache();
	for (const key of ['rio:cutoffs:eu', 'rio:cutoffs:us', 'rio:season', 'rio:score-tiers']) {
		memoryCacheDelete(key);
	}
});

afterEach(() => {
	vi.useRealTimers();
});

describe('getSeasonCutoffs', () => {
	it('fetches the current season once and keeps the copy', async () => {
		route({ 'season-cutoffs': () => respond(cutoffsJson(4133.6)) });
		const first = await getSeasonCutoffs('eu');
		const second = await getSeasonCutoffs('eu');
		expect(first?.title.score).toBe(4133.6);
		expect(second).toBe(first);
		expect(fetchedUrls()).toEqual([
			'https://raider.io/api/v1/mythic-plus/season-cutoffs?season=season-mn-2&region=eu'
		]);
	});

	it('serves the last good copy when Raider.IO fails, then waits before asking again', async () => {
		route({ 'season-cutoffs': () => respond(cutoffsJson(4133.6)) });
		await getSeasonCutoffs('eu');

		vi.setSystemTime(NOW + 31 * 60 * 1000);
		memoryCacheDelete('rio:cutoffs:eu');
		route({ 'season-cutoffs': () => respond({ error: 'down' }, 503) });
		expect((await getSeasonCutoffs('eu'))?.title.score).toBe(4133.6);
		expect((await getSeasonCutoffs('eu'))?.title.score).toBe(4133.6);
		expect(fetchedUrls()).toHaveLength(2);

		vi.setSystemTime(NOW + 31 * 60 * 1000 + RAIDERIO_RETRY_AFTER_MS);
		route({ 'season-cutoffs': () => respond(cutoffsJson(4140)) });
		expect((await getSeasonCutoffs('eu'))?.title.score).toBe(4140);
	});

	it('returns null when Raider.IO fails and there is no earlier copy', async () => {
		route({ 'season-cutoffs': () => respond({ error: 'Bad Request' }) });
		expect(await getSeasonCutoffs('us')).toBeNull();
	});
});

describe('getWeekAffixes', () => {
	const affixes = (name: string) => ({ affix_details: [{ id: 1, name, description: '' }] });

	it('asks again after the weekly reset and never serves last week', async () => {
		route({ affixes: () => respond(affixes('Tyrannical')) });
		expect((await getWeekAffixes('eu'))?.affixes[0].name).toBe('Tyrannical');

		// EU resets Wednesday 04:00 UTC.
		vi.setSystemTime(Date.parse('2026-12-09T04:30:00Z'));
		route({ affixes: () => respond({ error: 'down' }, 500) });
		expect(await getWeekAffixes('eu')).toBeNull();
	});
});

describe('getRegionTitle', () => {
	it('projects the cutoff to an announced season end', async () => {
		route({
			'season-cutoffs': () => respond(cutoffsJson(4133.6)),
			'static-data': () => respond(staticJson)
		});
		const title = await getRegionTitle('eu', new Date(NOW));
		expect(title?.trend).toMatchObject({
			current: 4133.6,
			perWeek: 7,
			toSeasonEnd: true,
			projectedAt: '2026-12-21T04:00:00.000Z'
		});
	});

	it('is null without cutoffs', async () => {
		route({ 'static-data': () => respond(staticJson) });
		expect(await getRegionTitle('us', new Date(NOW))).toBeNull();
	});
});

describe('getScoreTiers', () => {
	const tiersJson = [
		{ score: 3000, rgbHex: '#256ede' },
		{ score: 200, rgbHex: '#ffffff' }
	];

	/** Cloudflare's per-data-centre cache and waitUntil, as a worker sees them. */
	function cloudflare() {
		const entries = new Map<string, { body: string; cacheControl: string | null }>();
		const background: Promise<unknown>[] = [];
		const platform = {
			caches: {
				default: {
					match: vi.fn(async (key: string) => {
						const entry = entries.get(key);
						return entry ? new Response(entry.body) : undefined;
					}),
					put: vi.fn(async (key: string, response: Response) => {
						entries.set(key, {
							body: await response.text(),
							cacheControl: response.headers.get('cache-control')
						});
					})
				}
			},
			context: { waitUntil: (promise: Promise<unknown>) => void background.push(promise) }
		} as unknown as App.Platform;
		return { platform, entries, background };
	}

	/** A worker that has just started: nothing in memory. */
	function newWorker() {
		resetRaiderioSeasonCache();
		memoryCacheDelete('rio:score-tiers');
	}

	it('asks Raider.IO for the season once and keeps the copy', async () => {
		route({ '/score-tiers': () => respond(tiersJson) });
		const tiers = await getScoreTiers();
		expect(tiers).toEqual([
			[3000, '256ede'],
			[200, 'ffffff']
		]);
		await getScoreTiers();
		expect(fetchedUrls()).toEqual([
			'https://raider.io/api/v1/mythic-plus/score-tiers?season=season-mn-2'
		]);
	});

	it('shares one copy between the workers of a data centre', async () => {
		route({ '/score-tiers': () => respond(tiersJson) });
		const { platform, entries, background } = cloudflare();
		const first = await getScoreTiers(platform);
		await Promise.all(background);
		expect([...entries.values()][0].cacheControl).toBe('public, max-age=21600');

		newWorker();
		expect(await getScoreTiers(platform)).toEqual(first);
		expect(http.fetchWithRateLimit).toHaveBeenCalledTimes(1);
	});

	it('asks Raider.IO when the shared copy is missing, unreadable or fails', async () => {
		route({ '/score-tiers': () => respond(tiersJson) });
		const { platform, entries } = cloudflare();
		entries.set('https://mrmythical.com/__cache/score-tiers/v1/season-mn-2', {
			body: '{"not":"tiers"}',
			cacheControl: null
		});
		expect(await getScoreTiers(platform)).toHaveLength(2);

		newWorker();
		vi.mocked(platform.caches.default.match).mockRejectedValue(new Error('no cache here'));
		expect(await getScoreTiers(platform)).toHaveLength(2);
		expect(http.fetchWithRateLimit).toHaveBeenCalledTimes(2);
	});

	it('is null when Raider.IO fails and there is no earlier copy', async () => {
		route({ '/score-tiers': () => respond({ error: 'down' }, 500) });
		expect(await getScoreTiers()).toBeNull();
	});

	it('gives a page no colours after the wait, and the next page the finished load', async () => {
		let answer: (response: Response) => void = () => {};
		http.fetchWithRateLimit.mockReturnValue(
			new Promise<Response>((resolve) => {
				answer = resolve;
			})
		);
		const { platform, background } = cloudflare();
		const page = getScoreTiersWithin(700, platform);
		await vi.advanceTimersByTimeAsync(700);
		expect(await page).toBeNull();
		// The load was handed to the worker to finish after the response.
		expect(background).toHaveLength(1);

		answer(new Response(JSON.stringify(tiersJson)));
		await Promise.all(background);
		expect(await getScoreTiersWithin(700, platform)).toHaveLength(2);
		expect(http.fetchWithRateLimit).toHaveBeenCalledTimes(1);
	});
});
