import type { RequestHandler } from './$types';
import { env } from '$lib/server/privateEnv';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError } from '$lib/server/logger';
import { hasCronSecret } from '$lib/server/cronAuth';
import { refreshKnownScores } from '$lib/server/collector';
import { blizzardScoreSource } from '$lib/server/scoreSources';
import { isRegion } from '$lib/calculations/regions';

/**
 * Characters looked up per call. Each lookup is one Battle.net request that
 * fetchWithRateLimit may try twice more after a 429 or 503: 12 lookups make
 * at most 36 requests plus the token's, under the free plan's 50 subrequests
 * even while Battle.net is rate limiting.
 */
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 12;

/**
 * POST /api/collect/scores?region=eu[&limit=10]
 * Authorization: Bearer <COLLECTOR_SECRET>
 *
 * Looks up the Blizzard Mythic+ score of collected characters that have none
 * or one older than three days, at most 12 per call. Continue only while
 * `status` is pending; a stalled batch remains due.
 */
export const POST: RequestHandler = async ({ request, url }) => {
	const secret = env.COLLECTOR_SECRET;
	if (!secret) return apiError('Collection is not configured', 503);
	if (!hasCronSecret(request, secret)) return apiError('Unauthorized', 401);

	const region = url.searchParams.get('region')?.toLowerCase() ?? '';
	if (!isRegion(region)) return apiError('Invalid region', 400);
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
