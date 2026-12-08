import type { RequestHandler } from './$types';
import { env } from '$env/dynamic/private';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError } from '$lib/server/logger';
import { hasCronSecret } from '$lib/server/cronAuth';
import { refreshKnownScores } from '$lib/server/collector';
import { blizzardScoreSource } from '$lib/server/scoreSources';

const REGIONS = new Set(['us', 'eu', 'kr', 'tw']);
const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 40;

/**
 * POST /api/collect/scores?region=eu[&limit=25]
 * Authorization: Bearer <COLLECTOR_SECRET>
 *
 * Looks up the Blizzard Mythic+ score of collected characters that have none
 * or one older than three days. Continue only while `status` is pending; a stalled batch remains due.
 */
export const POST: RequestHandler = async ({ request, url }) => {
	const secret = env.COLLECTOR_SECRET;
	if (!secret) return apiError('Collection is not configured', 503);
	if (!hasCronSecret(request, secret)) return apiError('Unauthorized', 401);

	const region = url.searchParams.get('region')?.toLowerCase() ?? '';
	if (!REGIONS.has(region)) return apiError('Invalid region', 400);
	const limit = Math.min(
		MAX_LIMIT,
		Math.max(1, Number(url.searchParams.get('limit')) || DEFAULT_LIMIT)
	);

	try {
		return apiOk(await refreshKnownScores(region, blizzardScoreSource, limit));
	} catch (error) {
		return handleApiError('api/collect/scores', error, 'Score collection failed');
	}
};
