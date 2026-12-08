import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { battletagFromParam } from '$lib/calculations/publicProfile';
import { loadPublicProfile, type PublicProfile } from '$lib/server/publicProfile';
import { logServerError } from '$lib/server/logger';

/** The same words for a BattleTag nobody signed in with and for a private profile. */
const NOT_FOUND =
	'There is no public profile for that BattleTag. The player has not signed in here, or keeps their profile private.';

/**
 * /profile/<Name>-<1234>: a player's public profile. Private until the
 * player turns it on; until then only the player sees it, as a preview.
 */
export const load: PageServerLoad = async ({ params, parent, depends, url, platform }) => {
	depends('app:profile');
	const battletag = battletagFromParam(params.tag);
	if (!battletag) error(404, NOT_FOUND);

	const { session } = await parent();
	let profile: PublicProfile | null;
	try {
		profile = await loadPublicProfile(battletag, session?.user?.id ?? null, {
			waitUntil: (promise) => platform?.context?.waitUntil(promise)
		});
	} catch (err) {
		logServerError('profile', 'public profile failed to load', err);
		error(500, 'This profile could not be loaded right now. Try again in a minute.');
	}
	if (!profile) error(404, NOT_FOUND);

	// One address per profile: the BattleTag as Battle.net spells it.
	if (decodeURIComponent(url.pathname) !== decodeURIComponent(profile.path)) {
		redirect(301, profile.path);
	}
	return { profile };
};
