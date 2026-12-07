import type { RequestHandler } from '@sveltejs/kit';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError } from '$lib/server/logger';
import { ARMORY_REGIONS, fetchArmoryProfile } from '$lib/server/armory';

/**
 * GET /api/gearing/character?name=&region=&realm=
 *
 * Battle.net equipment + statistics proxy for the Gearing Dashboard.
 * Returns item IDs/bonuses, per-item combat ratings, and the live paper-doll
 * vector from the character statistics endpoint (addon-equivalent base stats).
 */

const MAX_NAME_LEN = 32;
const MAX_REALM_LEN = 64;

export const GET: RequestHandler = async ({ url }) => {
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

	try {
		const profile = await fetchArmoryProfile(regionLc, realm, name);
		if (!profile) return apiError('Character not found', 404);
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
