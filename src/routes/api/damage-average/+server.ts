import type { RequestHandler } from '@sveltejs/kit';
import { getRaidDb } from '$lib/db';
import { damageAverages } from '$lib/db/schema';
import { and, eq, asc } from 'drizzle-orm';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError } from '$lib/server/logger';
import { keptResponse } from '$lib/server/edgeCache';
import { parsePositiveId } from '$lib/server/positiveId';
import { RaidDifficulty } from '$lib/raidDifficulty';

/**
 * Stands in for `n` when a row has no sample_count. The table is filled by an
 * outside collector and the column may be empty; the chart drops points with
 * fewer than this many fights, so an unknown count is kept as before rather
 * than blanking every chart.
 */
const UNKNOWN_SAMPLE_COUNT = 5;

/**
 * How long Cloudflare keeps a boss's averages. They change only when the
 * outside collector runs, so every preview after the first is answered
 * without a database connection for a few hours.
 */
const EDGE_CACHE_S = 3 * 60 * 60;
/** A boss with no rows yet may be filled by the next collector run, so "none" is kept briefly. */
const EMPTY_CACHE_S = 15 * 60;
/** Bump to drop every copy in Cloudflare's cache when the answer's shape changes. */
const CACHE_VERSION = 1;

/** One key per boss and difficulty, whatever else the query string holds. */
function cacheKey(origin: string, bossId: number, difficulty: number): string {
	return `${origin}/api/damage-average?bossId=${bossId}&difficulty=${difficulty}&cache=${CACHE_VERSION}`;
}

export const GET: RequestHandler = async ({ url, platform }) => {
	const bossIdParam = url.searchParams.get('bossId');
	if (!bossIdParam) {
		return apiError('No bossId provided', 400);
	}
	const bossId = parsePositiveId(bossIdParam);
	if (bossId === null) {
		return apiError('bossId must be a whole number', 400);
	}
	const difficulty = RaidDifficulty.parse(url.searchParams.get('difficulty'));

	const cache = platform?.caches?.default;
	const key = cacheKey(url.origin, bossId, difficulty);
	const kept = await keptResponse(cache, key);
	if (kept) {
		// The cache's own lifetime is not for the browser.
		kept.headers.delete('cache-control');
		return kept;
	}

	try {
		const data = await getRaidDb()
			.select({
				time_seconds: damageAverages.timeSeconds,
				avg_damage: damageAverages.avgDamage,
				std_dev: damageAverages.stdDev,
				sample_count: damageAverages.sampleCount,
				confidence_interval: damageAverages.confidenceInterval,
				encounter_id: damageAverages.encounterId
			})
			.from(damageAverages)
			.where(and(eq(damageAverages.encounterId, bossId), eq(damageAverages.difficulty, difficulty)))
			.orderBy(asc(damageAverages.timeSeconds));

		const processedData = data.map((row) => ({
			time_seconds: row.time_seconds,
			avg: row.avg_damage,
			std: row.std_dev,
			n: row.sample_count ?? UNKNOWN_SAMPLE_COUNT,
			ci: row.confidence_interval,
			encounter_id: row.encounter_id
		}));

		if (cache) {
			const lifetime = processedData.length > 0 ? EDGE_CACHE_S : EMPTY_CACHE_S;
			const copy = new Response(JSON.stringify(processedData), {
				headers: {
					'content-type': 'application/json',
					'cache-control': `public, max-age=${lifetime}`
				}
			});
			const put = cache.put(key, copy).catch(() => undefined);
			(platform?.ctx ?? platform?.context)?.waitUntil(put);
		}

		return apiOk(processedData);
	} catch (error) {
		// The full error is logged; the visitor gets a plain message, never
		// Postgres or connection details.
		return handleApiError('api/damage-average', error, 'Could not load the damage averages.');
	}
};
