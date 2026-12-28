import type { RequestHandler } from './$types';
import { env } from '$lib/server/privateEnv';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError } from '$lib/server/logger';
import { hasCronSecret } from '$lib/server/cronAuth';
import { crawlLeaderboards, DEFAULT_CRAWL_LIMITS } from '$lib/server/collector';
import { blizzardGameData } from '$lib/server/leaderboards';
import { isRegion } from '$lib/calculations/regions';

/**
 * Leaderboards read per call. The free plan allows 10 ms of CPU per request,
 * and one leaderboard can be a 1 MB body of 500 runs (Korea, Taiwan) that is
 * parsed and then saved with thousands of SQL parameters; more than two would
 * get the call killed part way through. The crawler stores its place after
 * each leaderboard, so small calls only mean more of them.
 *
 * Subrequests, counting fetchWithRateLimit's up to 2 retries per call: the
 * token (1), the current period (3), the realm index when a crawl starts (3),
 * each realm's dungeon list (3) and each leaderboard (3). Two leaderboards on
 * two realms is at most 19, well under the free plan's 50.
 */
const MAX_BOARDS = 2;
/** A realm has one leaderboard per dungeon; `realms` is the older parameter. */
const BOARDS_PER_REALM = 8;

/**
 * POST /api/collect/leaderboards?region=eu[&boards=2]
 * Authorization: Bearer <COLLECTOR_SECRET>
 *
 * Reads the next dungeon leaderboards of the region's connected realms and
 * stores the runs and their members: up to `boards` of them (at most 2, the
 * default; larger values are lowered to it), and none started after 15
 * seconds. Keep calling while `remaining` is true. When a crawl is done, calls
 * do nothing until 12 hours have passed or a new week starts.
 */
export const POST: RequestHandler = async ({ request, url }) => {
	const secret = env.COLLECTOR_SECRET;
	if (!secret) return apiError('Collection is not configured', 503);
	if (!hasCronSecret(request, secret)) return apiError('Unauthorized', 401);

	const region = url.searchParams.get('region')?.toLowerCase() ?? '';
	if (!isRegion(region)) return apiError('Invalid region', 400);
	const realms = Number(url.searchParams.get('realms')) * BOARDS_PER_REALM;
	const maxBoards = Math.min(
		MAX_BOARDS,
		Math.max(1, Math.floor(Number(url.searchParams.get('boards')) || realms || MAX_BOARDS))
	);

	try {
		return apiOk(
			await crawlLeaderboards(region, blizzardGameData(region), {
				...DEFAULT_CRAWL_LIMITS,
				maxBoards
			})
		);
	} catch (error) {
		return handleApiError('api/collect/leaderboards', error, 'Leaderboard collection failed');
	}
};
