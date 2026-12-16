import type { RequestHandler } from '@sveltejs/kit';
import { getRaidDb } from '$lib/db';
import { damageAverages } from '$lib/db/schema';
import { and, eq, asc } from 'drizzle-orm';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError } from '$lib/server/logger';
import { RaidDifficulty } from '$lib/raidDifficulty';

/**
 * Stands in for `n` when a row has no sample_count. The table is filled by an
 * outside collector and the column may be empty; the chart drops points with
 * fewer than this many fights, so an unknown count is kept as before rather
 * than blanking every chart.
 */
const UNKNOWN_SAMPLE_COUNT = 5;

/** A boss id is a positive whole number; anything else would fail in Postgres. */
function parseBossId(raw: string): number | null {
	if (!/^\d{1,9}$/.test(raw)) return null;
	const id = Number(raw);
	return id > 0 ? id : null;
}

export const GET: RequestHandler = async ({ url }) => {
	const bossIdParam = url.searchParams.get('bossId');
	if (!bossIdParam) {
		return apiError('No bossId provided', 400);
	}
	const bossId = parseBossId(bossIdParam);
	if (bossId === null) {
		return apiError('bossId must be a whole number', 400);
	}
	const difficulty = RaidDifficulty.parse(url.searchParams.get('difficulty'));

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

		return apiOk(processedData);
	} catch (error) {
		// The full error is logged; the visitor gets a plain message, never
		// Postgres or connection details.
		return handleApiError('api/damage-average', error, 'Could not load the damage averages.');
	}
};
