import type { RequestHandler } from './$types';
import { env } from '$lib/server/privateEnv';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError, logServerError } from '$lib/server/logger';
import { hasCronSecret } from '$lib/server/cronAuth';
import { refreshTrackedGuilds } from '$lib/server/guildService';
import { deleteExpiredSessions } from '$lib/db/users';
import { isRegion } from '$lib/calculations/regions';

/**
 * Battle.net requests per call, counted by refreshTrackedGuilds: two per
 * roster, one per member lookup, and three kept back for the token and the
 * current season. The job's readers never retry a 429 or 503 (a failed
 * lookup is simply due again later), so each counted request is exactly one
 * subrequest and 40 stays under the free plan's 50.
 */
const DEFAULT_BUDGET = 30;
const MAX_BUDGET = 40;

/**
 * POST /api/collect/guilds?region=eu[&budget=30]
 * Authorization: Bearer <COLLECTOR_SECRET>
 *
 * Keeps guild pages fresh without visitors, for guilds opened in the last two
 * weeks or posted to Discord: rosters older than a day are fetched again, and
 * members not looked up for four hours, or not since the weekly reset, are
 * looked up (see JOB_MEMBER_FRESH_MS). Keep calling while `remaining` is true.
 *
 * The call that finishes the US queue also deletes expired sign-in sessions
 * (Auth.js never deletes a session whose browser does not come back), so
 * that runs once per scheduled run. Its count is in `sessionsDeleted`; when
 * it fails, the guild result is still returned and the next run tries again.
 */
export const POST: RequestHandler = async ({ request, url }) => {
	const secret = env.COLLECTOR_SECRET;
	if (!secret) return apiError('Collection is not configured', 503);
	if (!hasCronSecret(request, secret)) return apiError('Unauthorized', 401);

	const region = url.searchParams.get('region')?.toLowerCase() ?? '';
	if (!isRegion(region)) return apiError('Invalid region', 400);
	const budget = Math.min(
		MAX_BUDGET,
		Math.max(3, Number(url.searchParams.get('budget')) || DEFAULT_BUDGET)
	);

	try {
		const result = await refreshTrackedGuilds(region, budget);
		if (region !== 'us' || result.remaining) return apiOk(result);
		try {
			return apiOk({ ...result, sessionsDeleted: await deleteExpiredSessions() });
		} catch (error) {
			logServerError('api/collect/guilds', 'expired sessions could not be deleted', error);
			return apiOk(result);
		}
	} catch (error) {
		return handleApiError('api/collect/guilds', error, 'Guild refresh failed');
	}
};
