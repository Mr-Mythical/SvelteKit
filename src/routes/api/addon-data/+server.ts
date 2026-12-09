import type { RequestHandler } from './$types';
import { env } from '$env/dynamic/private';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { hasCronSecret } from '$lib/server/cronAuth';
import { logServerWarn } from '$lib/server/logger';
import { buildAddonData } from '$lib/server/addonData';
import { getRegionTitle, getScoreTiers } from '$lib/server/raiderioSeason';
import { BADGE_MAX_AGE_MS } from '$lib/server/supporterBadges';
import { listSupporterCharacters } from '$lib/db/patreonLinks';
import { hiddenAmong } from '$lib/db/publicProfiles';
import { rankedProfiles } from '$lib/db/gradientLeaderboard';
import { getUserDb } from '$lib/db/userDb';

/**
 * GET /api/addon-data
 * Authorization: Bearer <ADDON_DATA_SECRET>
 *
 * The site's data for the Mr. Mythical addons: season title per region,
 * supporter badges and public profiles with their gradients (see
 * `$lib/server/addonData`). The leaderboard server reads it once a day and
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
		supporterCharacters: async () =>
			(await listSupporterCharacters(new Date(Date.now() - BADGE_MAX_AGE_MS))).map(
				({ region, realm, name }) => ({ region, realm, name })
			),
		hiddenAmong: (characters) => hiddenAmong(characters, db),
		rankedProfiles: (bar, limit) => rankedProfiles(bar, limit, db),
		log: (message, error) => logServerWarn('api/addon-data', message, error)
	});

	setHeaders({ 'cache-control': 'no-store' });
	return apiOk(data);
};
