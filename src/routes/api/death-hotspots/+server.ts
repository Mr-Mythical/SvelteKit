import type { RequestHandler } from '@sveltejs/kit';
import { getRaidDb } from '$lib/db';
import { deathHotspots } from '$lib/db/schema';
import { and, eq, asc } from 'drizzle-orm';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError } from '$lib/server/logger';
import { parsePositiveId } from '$lib/server/positiveId';
import { RaidDifficulty } from '$lib/raidDifficulty';

export const GET: RequestHandler = async ({ url }) => {
	const bossIdParam = url.searchParams.get('bossId');
	if (!bossIdParam) {
		return apiError('No bossId provided', 400);
	}
	// "abc" would reach Postgres as NaN and fail there with a 500.
	const bossId = parsePositiveId(bossIdParam);
	if (bossId === null) {
		return apiError('bossId must be a whole number', 400);
	}
	const difficulty = RaidDifficulty.parse(url.searchParams.get('difficulty'));

	try {
		const data = await getRaidDb()
			.select({
				time_seconds: deathHotspots.timeSeconds,
				death_count: deathHotspots.deathCount,
				sample_count: deathHotspots.sampleCount
			})
			.from(deathHotspots)
			.where(and(eq(deathHotspots.encounterId, bossId), eq(deathHotspots.difficulty, difficulty)))
			.orderBy(asc(deathHotspots.timeSeconds));

		return apiOk(data);
	} catch (error) {
		// The full error is logged; the visitor gets a plain message, never
		// Postgres or connection details.
		return handleApiError('api/death-hotspots', error, 'Could not load the death hotspots.');
	}
};
