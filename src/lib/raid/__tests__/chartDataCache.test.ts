import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	RAID_CHART_CACHE_TTL_MS,
	damageAverageCacheKey,
	deathHotspotsCacheKey,
	keepSampledPoints,
	loadDamageAverage,
	loadDeathHotspots,
	readCachedArray,
	resetChartDataRequests,
	writeCachedArray
} from '../chartDataCache';

function okJson(body: unknown): Response {
	return { ok: true, status: 200, json: () => Promise.resolve(body) } as Response;
}

const point = { time_seconds: 0, avg: 100, std: 1, n: 5, ci: 1, encounter_id: 3470 };

describe('raid chart data cache', () => {
	beforeEach(() => {
		localStorage.clear();
		resetChartDataRequests();
		vi.mocked(fetch).mockReset();
	});

	afterEach(() => {
		localStorage.clear();
	});

	it('does not store an empty answer, so the next view fetches again', async () => {
		vi.mocked(fetch).mockResolvedValue(okJson([]));

		expect(await loadDamageAverage(3470, 'heroic')).toEqual([]);
		expect(localStorage.getItem(damageAverageCacheKey(3470, 4))).toBeNull();

		expect(await loadDamageAverage(3470, 'heroic')).toEqual([]);
		expect(fetch).toHaveBeenCalledTimes(2);
	});

	it('treats an empty array stored by older code as a miss', async () => {
		localStorage.setItem(
			damageAverageCacheKey(3470, 5),
			JSON.stringify({ ts: Date.now(), ttl: 7 * 24 * 60 * 60 * 1000, value: [] })
		);
		vi.mocked(fetch).mockResolvedValue(okJson([point]));

		expect(await loadDamageAverage(3470, 'mythic')).toEqual([point]);
		expect(fetch).toHaveBeenCalledWith('/api/damage-average?bossId=3470&difficulty=5');
	});

	it('serves a stored non-empty answer without fetching', async () => {
		writeCachedArray(damageAverageCacheKey(3470, 4), [point]);

		expect(await loadDamageAverage(3470, 4)).toEqual([point]);
		expect(fetch).not.toHaveBeenCalled();
	});

	it('drops expired entries', () => {
		const key = deathHotspotsCacheKey(1, 4);
		writeCachedArray(key, [{ time_seconds: 1, death_count: 1, sample_count: 2 }], 1000, 10_000);

		expect(readCachedArray(key, 10_500)).toHaveLength(1);
		expect(readCachedArray(key, 12_000)).toBeNull();
		expect(localStorage.getItem(key)).toBeNull();
	});

	it('uses one lifetime for every writer', () => {
		const key = damageAverageCacheKey(9, 4);
		writeCachedArray(key, [point]);
		const stored = JSON.parse(localStorage.getItem(key) ?? '{}');
		expect(stored.ttl).toBe(RAID_CHART_CACHE_TTL_MS);
	});

	it('expires an entry stored with a longer ttl after one day', () => {
		const key = damageAverageCacheKey(9, 5);
		const now = 1_000_000_000_000;
		const day = 24 * 60 * 60 * 1000;
		// What the old boss preview wrote: a week-long ttl under the same key.
		localStorage.setItem(key, JSON.stringify({ ts: now - 2 * day, ttl: 7 * day, value: [point] }));

		expect(readCachedArray(key, now)).toBeNull();
		expect(localStorage.getItem(key)).toBeNull();
	});

	it('shares one request between callers that ask at the same time', async () => {
		let resolve!: (response: Response) => void;
		vi.mocked(fetch).mockReturnValue(new Promise<Response>((r) => (resolve = r)));

		const first = loadDeathHotspots(3470, 'heroic');
		const second = loadDeathHotspots(3470, 4);
		resolve(okJson([{ time_seconds: 3, death_count: 2, sample_count: 10 }]));

		expect(await first).toEqual(await second);
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it('throws on an error status without reading the body', async () => {
		const json = vi.fn();
		vi.mocked(fetch).mockResolvedValue({ ok: false, status: 502, json } as unknown as Response);

		await expect(loadDamageAverage(1, 'heroic')).rejects.toThrow('502');
		expect(json).not.toHaveBeenCalled();
	});

	it('throws when the body is not a list', async () => {
		vi.mocked(fetch).mockResolvedValue(okJson(null));
		await expect(loadDamageAverage(1, 'heroic')).rejects.toThrow('did not answer with a list');
	});

	it('lets a later call retry after a failure', async () => {
		vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'));
		await expect(loadDamageAverage(1, 'heroic')).rejects.toThrow('offline');

		vi.mocked(fetch).mockResolvedValue(okJson([point]));
		expect(await loadDamageAverage(1, 'heroic')).toEqual([point]);
	});

	it('keeps only seconds with enough kills behind them', () => {
		expect(keepSampledPoints([{ n: 4 }, { n: 5 }, { n: 30 }])).toEqual([{ n: 5 }, { n: 30 }]);
	});
});
