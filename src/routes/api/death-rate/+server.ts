import type { RequestHandler } from '@sveltejs/kit';
import { getRaidDb } from '$lib/db';
import { deathRate } from '$lib/db/schema';
import { eq, asc } from 'drizzle-orm';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError } from '$lib/server/logger';
import { parsePositiveId } from '$lib/server/positiveId';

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

	try {
		const data = await getRaidDb()
			.select({
				time_seconds: deathRate.timeSeconds,
				death_count: deathRate.deathCount,
				sample_count: deathRate.sampleCount
			})
			.from(deathRate)
			.where(eq(deathRate.encounterId, bossId))
			.orderBy(asc(deathRate.timeSeconds));

		return apiOk(data);
	} catch (error) {
		// The full error is logged; the visitor gets a plain message, never
		// Postgres or connection details.
		return handleApiError('api/death-rate', error, 'Could not load the death rate.');
	}
};
