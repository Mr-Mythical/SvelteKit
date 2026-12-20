import type { RequestHandler } from './$types';
import { env } from '$lib/server/privateEnv';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { hasCronSecret } from '$lib/server/cronAuth';
import { logServerWarn } from '$lib/server/logger';
import { buildAddonData } from '$lib/server/addonData';
import { getRegionTitle, getScoreTiers } from '$lib/server/raiderioSeason';
import { rankedProfiles } from '$lib/db/gradientLeaderboard';
import { getUserDb } from '$lib/db/userDb';

/**
 * GET /api/addon-data
 * Authorization: Bearer <ADDON_DATA_SECRET>
 *
 * The site's data for the Mr. Mythical addons: season title per region and
 * public profiles with their gradients (see `$lib/server/addonData`). The leaderboard server reads it once a day and
 * writes it into the addons' data files.
 */
export const GET: RequestHandler = async ({ request, platform, setHeaders }) => {
	const secret = env.ADDON_DATA_SECRET;
	if (!secret) return apiError('Addon data is not configured', 503);
	if (!hasCronSecret(request, secret)) return apiError('Unauthorized', 401);

	const db = getUserDb();
	const data = await buildAddonData({
		regionTitle: (region, now) => getRegionTitle(region, now),
		scoreTiers: () => getScoreTiers(platform),
		rankedProfiles: (bar, limit) => rankedProfiles(bar, limit, db),
		log: (message, error) => logServerWarn('api/addon-data', message, error)
	});

	setHeaders({ 'cache-control': 'no-store' });
	return apiOk(data);
};
