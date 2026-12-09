import type { RequestHandler } from './$types';
import { env } from '$env/dynamic/private';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError } from '$lib/server/logger';
import { hasCronSecret } from '$lib/server/cronAuth';
import { crawlLeaderboards, DEFAULT_CRAWL_LIMITS } from '$lib/server/collector';
import { blizzardGameData } from '$lib/server/leaderboards';

const REGIONS = new Set(['us', 'eu', 'kr', 'tw']);
// One leaderboard is one Blizzard request; stay under the free plan's 50 subrequests.
const MAX_BOARDS = 40;
/** A realm has one leaderboard per dungeon; `realms` is the older parameter. */
const BOARDS_PER_REALM = 8;

/**
 * POST /api/collect/leaderboards?region=eu[&boards=16]
 * Authorization: Bearer <COLLECTOR_SECRET>
 *
 * Reads the next dungeon leaderboards of the region's connected realms and
 * stores the runs and their members: up to `boards` of them, and none started
 * after 15 seconds. Keep calling while `remaining` is true. When a crawl is
 * done, calls do nothing until 12 hours have passed or a new week starts.
 */
export const POST: RequestHandler = async ({ request, url }) => {
	const secret = env.COLLECTOR_SECRET;
	if (!secret) return apiError('Collection is not configured', 503);
	if (!hasCronSecret(request, secret)) return apiError('Unauthorized', 401);

	const region = url.searchParams.get('region')?.toLowerCase() ?? '';
	if (!REGIONS.has(region)) return apiError('Invalid region', 400);
	const realms = Number(url.searchParams.get('realms')) * BOARDS_PER_REALM;
	const maxBoards = Math.min(
		MAX_BOARDS,
		Math.max(
			1,
			Math.floor(Number(url.searchParams.get('boards')) || realms || DEFAULT_CRAWL_LIMITS.maxBoards)
		)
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
