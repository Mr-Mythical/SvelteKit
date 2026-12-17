import type { RequestHandler } from './$types';
import { getUserRecents, addUserRecent, type CharacterRecentData } from '$lib/db/userRecents.js';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { requireSession } from '$lib/server/requireSession';
import { handleApiError, logServerWarn } from '$lib/server/logger';
import { parseJsonBody, parseRecentCharacterBody } from '$lib/server/requestBody';
import { getOrRefreshBlizzardAccessToken } from '$lib/auth/blizzardTokenCache';
import { discardBody, fetchWithTimeout, withAppTokenRetry } from '$lib/server/scoreSources';
import { isRegion } from '$lib/calculations/regions';
import { isRealmSlug, realmSlug } from '$lib/realm';
import { canonicalRealmSlug } from '$lib/server/realmSlug';
import { RECENT_CHARACTERS_MAX } from '$lib/recentLimits';
import { MAX_CHARACTER_LEVEL } from '$lib/data/season';

const MIN_CHARACTER_LEVEL = MAX_CHARACTER_LEVEL;
/** How long the level check may take; the player is waiting on the calculator. */
const LEVEL_TIMEOUT_MS = 5000;

function normalizeIdentityPart(value: string): string {
	return value.trim().toLowerCase();
}

function recentCharacterIdentity(region: string, realm: string, characterName: string): string {
	return `${normalizeIdentityPart(region)}::${normalizeIdentityPart(realm)}::${normalizeIdentityPart(characterName)}`;
}

function normalizeRegion(value: string): string {
	return normalizeIdentityPart(value);
}

/**
 * The realm as Battle.net slugs it, so "Tarren Mill", "tarren-mill" and the
 * squashed "tarrenmill" are one character and not three entries.
 */
function normalizeRealm(region: string, value: string): string {
	return canonicalRealmSlug(region, realmSlug(value));
}

function normalizeCharacterName(value: string): string {
	return value.trim();
}

type LevelLookup =
	| { status: 'ok'; level: number; className: string | null }
	| { status: 'not-found' }
	| { status: 'error' };

/**
 * The character's level from Battle.net. A 404 means there is no such
 * character (usually a typo), which is the player's mistake and not an
 * outage, so it is told apart from every other failure.
 */
async function fetchCharacterLevel(
	region: string,
	realm: string,
	characterName: string
): Promise<LevelLookup> {
	const nameLc = characterName.toLowerCase();
	try {
		const summaryUrl = `https://${region}.api.blizzard.com/profile/wow/character/${encodeURIComponent(realm)}/${encodeURIComponent(nameLc)}?namespace=profile-${region}&locale=en_US`;
		// A 401 (revoked or rotated app token) gets a new token and one more try.
		const summaryResponse = await withAppTokenRetry(getOrRefreshBlizzardAccessToken, (token) =>
			fetchWithTimeout(
				summaryUrl,
				{ headers: { Authorization: `Bearer ${token}` } },
				LEVEL_TIMEOUT_MS
			)
		);

		if (summaryResponse.status === 404) {
			await discardBody(summaryResponse);
			return { status: 'not-found' };
		}
		if (!summaryResponse.ok) {
			await discardBody(summaryResponse);
			logServerWarn('api/recent-characters', `level check status=${summaryResponse.status}`);
			return { status: 'error' };
		}

		const summaryData = (await summaryResponse.json()) as {
			level?: number;
			character_class?: { name?: string };
		};
		if (typeof summaryData.level !== 'number') return { status: 'error' };
		return {
			status: 'ok',
			level: summaryData.level,
			className:
				typeof summaryData.character_class?.name === 'string'
					? summaryData.character_class.name
					: null
		};
	} catch (error) {
		logServerWarn('api/recent-characters', 'level check failed', error);
		return { status: 'error' };
	}
}

export const GET: RequestHandler = async ({ locals }) => {
	const auth = await requireSession(locals);
	if ('response' in auth) return auth.response;

	try {
		const recentCharacters = await getUserRecents<CharacterRecentData>(
			auth.session.user.id,
			'character',
			RECENT_CHARACTERS_MAX
		);

		const dedupedByIdentity = new Map<string, CharacterRecentData>();
		for (const recent of recentCharacters) {
			const region = normalizeRegion(recent.entityData.region);
			// Rows saved before realms were slugged can hold "tarren mill".
			const realm = normalizeRealm(region, recent.entityData.realm);
			const characterName = normalizeCharacterName(recent.entityData.characterName);
			const className =
				typeof recent.entityData.className === 'string' ? recent.entityData.className : null;
			const identity = recentCharacterIdentity(region, realm, characterName);
			if (!dedupedByIdentity.has(identity)) {
				dedupedByIdentity.set(identity, { region, realm, characterName, className });
			}
		}

		const characters = Array.from(dedupedByIdentity.values());

		return apiOk(characters);
	} catch (error) {
		return handleApiError('api/recent-characters', error, 'Failed to fetch recent characters');
	}
};

/**
 * POST /api/recent-characters  { characterName, realm, region }
 *
 * Saves an endgame character to the signed-in player's recent list.
 * - 400 for a region outside us/eu/kr/tw or a realm that cannot be a slug,
 *   checked before the region is put into the Battle.net host name.
 * - 404 when Battle.net has no such character, 422 below the level limit.
 * - 502 only when Battle.net itself fails, the one case where the browser
 *   keeps the character locally until the API is back.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const auth = await requireSession(locals);
	if ('response' in auth) return auth.response;

	try {
		const parsed = await parseJsonBody(request, parseRecentCharacterBody);
		if (parsed instanceof Response) return parsed;
		const characterName = normalizeCharacterName(parsed.characterName);
		const region = normalizeRegion(parsed.region);
		if (!isRegion(region)) return apiError('Unknown region', 400);
		const realm = normalizeRealm(region, parsed.realm);
		if (!characterName || !isRealmSlug(realm)) return apiError('Invalid request body', 400);

		const profile = await fetchCharacterLevel(region, realm, characterName);
		if (profile.status === 'not-found') {
			return apiError('No character by that name on that realm', 404);
		}
		if (profile.status === 'error') {
			return apiError('Unable to verify character level', 502);
		}
		if (profile.level < MIN_CHARACTER_LEVEL) {
			return apiError('Only endgame characters can be saved', 422);
		}

		await addUserRecent(
			auth.session.user.id,
			'character',
			recentCharacterIdentity(region, realm, characterName),
			{
				characterName,
				realm,
				region,
				className: profile.className
			},
			characterName,
			`${realm} - ${region}`,
			{
				class: profile.className,
				level: profile.level,
				timestamp: Date.now()
			}
		);

		return apiOk({ success: true });
	} catch (error) {
		return handleApiError('api/recent-characters', error, 'Failed to add character');
	}
};
