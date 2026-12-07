import type { RequestHandler } from './$types';
import { env } from '$env/dynamic/private';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError } from '$lib/server/logger';
import { hasCronSecret } from '$lib/server/cronAuth';
import { refreshTrackedGuilds } from '$lib/server/guildService';

const REGIONS = new Set(['us', 'eu', 'kr', 'tw']);
// Battle.net requests per call; stays under Workers' subrequest limit (50 on the free plan).
const DEFAULT_BUDGET = 30;
const MAX_BUDGET = 40;

/**
 * POST /api/collect/guilds?region=eu[&budget=30]
 * Authorization: Bearer <COLLECTOR_SECRET>
 *
 * Keeps guild pages fresh without visitors: rosters older than a day are
 * fetched again and members not checked for 20 hours are looked up, for
 * guilds opened in the last two weeks or posted to Discord. Keep calling
 * while `remaining` is true.
 */
export const POST: RequestHandler = async ({ request, url }) => {
	const secret = env.COLLECTOR_SECRET;
	if (!secret) return apiError('Collection is not configured', 503);
	if (!hasCronSecret(request, secret)) return apiError('Unauthorized', 401);

	const region = url.searchParams.get('region')?.toLowerCase() ?? '';
	if (!REGIONS.has(region)) return apiError('Invalid region', 400);
	const budget = Math.min(
		MAX_BUDGET,
		Math.max(3, Number(url.searchParams.get('budget')) || DEFAULT_BUDGET)
	);

	try {
		return apiOk(await refreshTrackedGuilds(region, budget));
	} catch (error) {
		return handleApiError('api/collect/guilds', error, 'Guild refresh failed');
	}
};
