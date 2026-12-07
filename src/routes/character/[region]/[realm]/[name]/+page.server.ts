import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { characterPath, currentRaidSummaries } from '$lib/calculations/characterProfile';
import { RAIDS, bossGuidePath, currentSeasonBosses } from '$lib/types/bossData';
import {
	characterKeyFrom,
	loadCharacterProfile,
	REFRESH_AFTER_MS
} from '$lib/server/characterProfile';

const NOT_FOUND =
	'No character by that name on that realm. Check the spelling and the region, or the character may have been renamed or moved.';
const UNAVAILABLE = 'Battle.net is not responding right now. Try again in a minute.';

function keyFor(params: { region: string; realm: string; name: string }) {
	const key = characterKeyFrom(params.region, params.realm, params.name);
	if (!key) error(404, NOT_FOUND);
	return key;
}

export const load: PageServerLoad = async ({ params, url }) => {
	const key = keyFor(params);

	// One URL per character: lowercase realm slug and name.
	const canonical = characterPath(key.region, key.realm, key.name);
	if (decodeURIComponent(url.pathname) !== decodeURIComponent(canonical)) {
		redirect(301, canonical);
	}

	let profile;
	try {
		profile = await loadCharacterProfile(key);
	} catch (err) {
		console.error('[character] load failed:', err);
		error(502, UNAVAILABLE);
	}
	if (!profile) error(404, NOT_FOUND);

	// Boss names link to our guides: Mythic once Heroic is down, otherwise Heroic.
	const raids = currentRaidSummaries(
		profile.data.raids,
		Object.values(RAIDS)
			.filter((raid) => raid.current)
			.map((raid) => raid.name),
		currentSeasonBosses().map((boss) => ({ name: boss.name, slug: boss.slug }))
	).map((raid) => ({
		...raid,
		bosses: raid.bosses.map((boss) => ({
			...boss,
			href: boss.slug ? bossGuidePath(boss.slug, boss.kills.HEROIC ? 'mythic' : 'heroic') : null
		}))
	}));

	return { profile, raids, refreshAfterMs: REFRESH_AFTER_MS };
};

export const actions: Actions = {
	refresh: async ({ params }) => {
		const key = keyFor(params);
		try {
			const profile = await loadCharacterProfile(key, { refresh: true });
			if (!profile) return fail(404, { message: NOT_FOUND });
			if (profile.stale) return fail(503, { message: UNAVAILABLE });
		} catch (err) {
			console.error('[character] refresh failed:', err);
			return fail(503, { message: UNAVAILABLE });
		}
		return { refreshed: true };
	}
};
