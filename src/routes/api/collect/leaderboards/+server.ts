import type { RequestHandler } from './$types';
import { env } from '$env/dynamic/private';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError } from '$lib/server/logger';
import { hasCronSecret } from '$lib/server/cronAuth';
import { crawlLeaderboards } from '$lib/server/collector';
import { blizzardGameData } from '$lib/server/leaderboards';

const REGIONS = new Set(['us', 'eu', 'kr', 'tw']);
const DEFAULT_REALMS = 3;
// Each realm costs about 9 Blizzard requests; keep a call under Workers' subrequest limit.
const MAX_REALMS = 10;

/**
 * POST /api/collect/leaderboards?region=eu[&realms=3]
 * Authorization: Bearer <COLLECTOR_SECRET>
 *
 * Reads the Mythic+ leaderboards of the next few connected realms and stores
 * the runs and their members. Keep calling while `remaining` is true. When a
 * crawl is done, calls do nothing until 12 hours have passed or a new week starts.
 */
export const POST: RequestHandler = async ({ request, url }) => {
	const secret = env.COLLECTOR_SECRET;
	if (!secret) return apiError('Collection is not configured', 503);
	if (!hasCronSecret(request, secret)) return apiError('Unauthorized', 401);

	const region = url.searchParams.get('region')?.toLowerCase() ?? '';
	if (!REGIONS.has(region)) return apiError('Invalid region', 400);
	const realms = Math.min(
		MAX_REALMS,
		Math.max(1, Number(url.searchParams.get('realms')) || DEFAULT_REALMS)
	);

	try {
		return apiOk(await crawlLeaderboards(region, blizzardGameData(region), realms));
	} catch (error) {
		return handleApiError('api/collect/leaderboards', error, 'Leaderboard collection failed');
	}
};
