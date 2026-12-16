import type { RequestHandler } from '@sveltejs/kit';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError } from '$lib/server/logger';
import { ARMORY_REGIONS, fetchArmoryProfile } from '$lib/server/armory';
import { characterKeyFrom } from '$lib/server/characterProfile';
import { ownsCharacter } from '$lib/server/characterViewer';
import { getStoredCharacters } from '$lib/data/myWow/userCharacters';
import { isCharacterHidden, type CharacterKey } from '$lib/db/characterSnapshots';
import { getUserDb } from '$lib/db/userDb';

/**
 * GET /api/gearing/character?name=&region=&realm=
 *
 * Battle.net equipment + statistics proxy for the Gearing Dashboard.
 * Returns item IDs/bonuses, per-item combat ratings, and the live paper-doll
 * vector from the character statistics endpoint (addon-equivalent base stats).
 *
 * A character whose owner hid its page answers 404, as a missing character
 * does, to everyone but the owner: the gear list shows as much as the page.
 */

const MAX_NAME_LEN = 32;
const MAX_REALM_LEN = 64;
const NOT_FOUND = 'Character not found';

/**
 * True when the character's page is hidden and the visitor does not own it.
 * The session and roster are only read for a hidden character.
 */
async function hiddenFromVisitor(
	key: CharacterKey,
	visitorId: () => Promise<string | null>
): Promise<boolean> {
	// One client for both queries of this request.
	const db = getUserDb();
	if (!(await isCharacterHidden(key, db))) return false;
	const userId = await visitorId();
	return !userId || !ownsCharacter(await getStoredCharacters(userId, db), key);
}

export const GET: RequestHandler = async ({ url, locals }) => {
	const name = url.searchParams.get('name');
	const region = url.searchParams.get('region');
	const realm = url.searchParams.get('realm');

	if (!name || !region || !realm) {
		return apiError('Missing parameters: name, region, realm', 400);
	}
	if (name.length > MAX_NAME_LEN || realm.length > MAX_REALM_LEN) {
		return apiError('Invalid character name or realm', 400);
	}

	const regionLc = region.toLowerCase();
	if (!ARMORY_REGIONS.has(regionLc)) {
		return apiError('Invalid region', 400);
	}

	// The same key the character page uses, so a hidden page is found here
	// however the realm was spelt. No key means no character can match.
	const key = characterKeyFrom(regionLc, realm, name);
	if (!key) return apiError(NOT_FOUND, 404);

	// Checked before Battle.net, so a hidden character costs no Battle.net
	// calls. A failed check fails closed: nothing is shown.
	try {
		const hidden = await hiddenFromVisitor(key, async () => {
			const session = await (locals.auth?.() ?? locals.getSession?.());
			return session?.user?.id ?? null;
		});
		if (hidden) return apiError(NOT_FOUND, 404);
	} catch (error) {
		return handleApiError(
			'api/gearing/character',
			error,
			'Could not load this character. Try again shortly.',
			503
		);
	}

	try {
		const profile = await fetchArmoryProfile(regionLc, realm, name);
		if (!profile) return apiError(NOT_FOUND, 404);
		return apiOk(profile);
	} catch (error) {
		return handleApiError(
			'api/gearing/character',
			error,
			'Failed to fetch character equipment from Battle.net.',
			502
		);
	}
};
