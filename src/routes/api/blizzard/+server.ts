import type { RequestHandler } from '@sveltejs/kit';
import { getOrRefreshBlizzardAccessToken } from '$lib/auth/blizzardTokenCache';
import type { BlizzardCharacterSummary } from '$lib/types/blizzard';
import type { BlizzardCharacterFull } from '$lib/types/blizzardFull';
import type { BlizzardCharacterMedia } from '$lib/types/blizzardMedia';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError, logServerWarn } from '$lib/server/logger';
import { discardBody, fetchWithTimeout } from '$lib/server/scoreSources';
import { isRegion } from '$lib/calculations/regions';
import { isRealmSlug, realmSlug } from '$lib/realm';
import { canonicalRealmSlug } from '$lib/server/realmSlug';
import { isBotUserAgent } from '$lib/bots';

/** How long each Battle.net call may take; the calculator is waiting on it. */
const BLIZZARD_TIMEOUT_MS = 7000;
/** Battle.net names are at most 12 letters; this leaves room for any spelling. */
const MAX_NAME_LENGTH = 24;

/**
 * Media with no pictures, for a character whose media call failed. Many
 * characters have no rendered media and answer 404 there, and the summary
 * alone is enough for the calculator.
 */
function noMedia(summary: BlizzardCharacterSummary): BlizzardCharacterMedia {
	return {
		_links: { self: { href: '' } },
		character: {
			key: { href: summary._links?.self?.href ?? '' },
			name: summary.name,
			id: summary.id,
			realm: summary.realm
		},
		assets: []
	};
}

/**
 * GET /api/blizzard?name=&region=&realm=
 *
 * A character's Battle.net summary with its media, for the calculator.
 * - 400 for missing parameters or a region outside us/eu/kr/tw, checked
 *   before the region is put into the Battle.net host name.
 * - 403 for crawlers and scripts, which would spend the site's quota.
 * - 404 when Battle.net has no such character (a typo, not an outage).
 * - 502 when Battle.net fails.
 */
export const GET: RequestHandler = async ({ url, request }) => {
	if (isBotUserAgent(request.headers.get('user-agent'))) {
		return apiError('Not available to crawlers', 403);
	}

	const name = url.searchParams.get('name')?.trim();
	const region = url.searchParams.get('region')?.trim().toLowerCase();
	const realm = url.searchParams.get('realm');

	if (!name || !region || !realm) {
		return apiError('Missing parameters', 400);
	}
	if (!isRegion(region)) {
		return apiError('Unknown region', 400);
	}

	// Blizzard profile API requires lowercased name and realm slug.
	const realmLc = canonicalRealmSlug(region, realmSlug(realm));
	const nameLc = name.toLowerCase();
	if (!isRealmSlug(realmLc) || nameLc.length > MAX_NAME_LENGTH) {
		return apiError('Invalid parameters', 400);
	}

	try {
		const token = await getOrRefreshBlizzardAccessToken();

		const base = `https://${region}.api.blizzard.com/profile/wow/character/${encodeURIComponent(realmLc)}/${encodeURIComponent(nameLc)}`;
		const query = `?namespace=profile-${region}&locale=en_US`;
		const init = { headers: { Authorization: `Bearer ${token}` } };

		const [summaryResponse, mediaResponse] = await Promise.all([
			fetchWithTimeout(`${base}${query}`, init, BLIZZARD_TIMEOUT_MS),
			// A failed media call must not lose the summary.
			fetchWithTimeout(`${base}/character-media${query}`, init, BLIZZARD_TIMEOUT_MS).catch(
				() => null
			)
		]);

		if (!summaryResponse.ok) {
			await discardBody(summaryResponse);
			if (mediaResponse) await discardBody(mediaResponse);
			if (summaryResponse.status === 404) {
				return apiError('Character not found', 404);
			}
			logServerWarn('api/blizzard', `summary status=${summaryResponse.status}`);
			return apiError('Failed to fetch character data from Blizzard.', 502);
		}

		const summaryData = (await summaryResponse.json()) as BlizzardCharacterSummary;
		let mediaData: BlizzardCharacterMedia | null = null;
		if (mediaResponse?.ok) {
			mediaData = (await mediaResponse.json().catch(() => null)) as BlizzardCharacterMedia | null;
		} else if (mediaResponse) {
			await discardBody(mediaResponse);
		}

		const combinedData: BlizzardCharacterFull = {
			...summaryData,
			media: mediaData && Array.isArray(mediaData.assets) ? mediaData : noMedia(summaryData)
		};

		return apiOk(combinedData);
	} catch (error) {
		return handleApiError(
			'api/blizzard',
			error,
			'Failed to fetch character data from Blizzard.',
			502
		);
	}
};
