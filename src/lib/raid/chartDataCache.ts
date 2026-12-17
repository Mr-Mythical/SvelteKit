/**
 * Loads the per-boss raid chart data (world damage averages and death
 * hotspot rows) for the boss pages, the boss previews and the log page, and
 * keeps a copy in localStorage.
 *
 * Every chart that shows a boss reads the same keys, so they all have to
 * agree on two things, which is why the loading lives here once:
 *
 * - An empty answer is never stored. A boss with no kills in the database yet
 *   answers [], and storing that would hide the real data for a day after the
 *   first kills arrive. A stored [] (written by older code) counts as a miss.
 * - One lifetime per key prefix, so a preview tile cannot store an entry that
 *   outlives what the boss page expects.
 *
 * Requests for the same key that start while one is still running share it,
 * so the boss page's chart and hotspot list make one call between them.
 */
import { RaidDifficulty, type ChartDifficulty } from '$lib/raidDifficulty';

/** Both datasets are rebuilt by a daily job, so a day is the useful lifetime. */
export const RAID_CHART_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Points averaged over fewer kills than this are too noisy to draw. The API
 * sends the real per-second sample count as `n`.
 */
export const MIN_SAMPLE_COUNT = 5;

export interface DamageAverageRecord {
	time_seconds: number;
	avg: number;
	std: number;
	n: number;
	ci: number;
	encounter_id: number;
}

export interface DeathHotspotRow {
	time_seconds: number;
	death_count: number;
	sample_count: number;
}

export function damageAverageCacheKey(bossId: number, difficultyId: number): string {
	return `damage-average:${bossId}:${difficultyId}`;
}

export function deathHotspotsCacheKey(bossId: number, difficultyId: number): string {
	return `death-hotspots:${bossId}:${difficultyId}`;
}

/**
 * Reads a cached array. Returns null on a miss, an entry older than its ttl
 * or RAID_CHART_CACHE_TTL_MS (whichever is shorter), a broken entry or a
 * stored empty array.
 */
export function readCachedArray<T>(key: string, now = Date.now()): T[] | null {
	try {
		const raw = localStorage.getItem(key);
		if (!raw) return null;
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== 'object') return null;
		const { ts, ttl, value } = parsed as { ts?: unknown; ttl?: unknown; value?: unknown };
		if (typeof ts !== 'number' || typeof ttl !== 'number' || !ts || !ttl) return null;
		// The stored ttl is capped at today's lifetime: older code wrote some of
		// these keys with a week-long ttl, and those entries must not outlive
		// the daily rebuild either.
		if (now - ts > Math.min(ttl, RAID_CHART_CACHE_TTL_MS)) {
			localStorage.removeItem(key);
			return null;
		}
		if (!Array.isArray(value) || value.length === 0) return null;
		return value as T[];
	} catch {
		return null;
	}
}

/** Stores a non-empty array. Empty arrays are skipped so they are fetched again. */
export function writeCachedArray<T>(
	key: string,
	value: T[],
	ttlMs = RAID_CHART_CACHE_TTL_MS,
	now = Date.now()
): void {
	if (!Array.isArray(value) || value.length === 0) return;
	try {
		localStorage.setItem(key, JSON.stringify({ ts: now, ttl: ttlMs, value }));
	} catch {
		// Storage can be full or blocked; the data was still loaded.
	}
}

const inFlight = new Map<string, Promise<unknown[]>>();

async function loadArray<T>(key: string, url: string): Promise<T[]> {
	const cached = readCachedArray<T>(key);
	if (cached) return cached;

	const running = inFlight.get(key);
	if (running) return running as Promise<T[]>;

	const request = (async () => {
		const response = await fetch(url);
		// Checked before parsing: an HTML error page from the edge would
		// otherwise surface as a JSON parse error.
		if (!response.ok) throw new Error(`${url} answered ${response.status}`);
		const body: unknown = await response.json();
		if (!Array.isArray(body)) throw new Error(`${url} did not answer with a list`);
		writeCachedArray(key, body);
		return body as T[];
	})();

	inFlight.set(key, request);
	try {
		return await request;
	} finally {
		inFlight.delete(key);
	}
}

/** World damage-taken averages for one boss and difficulty. Throws on failure. */
export function loadDamageAverage(
	bossId: number,
	difficulty: ChartDifficulty | number
): Promise<DamageAverageRecord[]> {
	const difficultyId = RaidDifficulty.resolve(difficulty).id;
	return loadArray<DamageAverageRecord>(
		damageAverageCacheKey(bossId, difficultyId),
		`/api/damage-average?${RaidDifficulty.query(bossId, difficultyId)}`
	);
}

/** Deaths per second for one boss and difficulty. Throws on failure. */
export function loadDeathHotspots(
	bossId: number,
	difficulty: ChartDifficulty | number
): Promise<DeathHotspotRow[]> {
	const difficultyId = RaidDifficulty.resolve(difficulty).id;
	return loadArray<DeathHotspotRow>(
		deathHotspotsCacheKey(bossId, difficultyId),
		`/api/death-hotspots?${RaidDifficulty.query(bossId, difficultyId)}`
	);
}

/** Drops seconds averaged over too few kills to be meaningful. */
export function keepSampledPoints<T extends { n: number }>(records: T[]): T[] {
	return records.filter((record) => record.n >= MIN_SAMPLE_COUNT);
}

/** For tests: forget requests that are still running. */
export function resetChartDataRequests(): void {
	inFlight.clear();
}
