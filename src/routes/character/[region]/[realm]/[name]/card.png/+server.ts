import { error, redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { characterKeyFrom, loadCharacterProfile } from '$lib/server/characterProfile';
import { isCharacterHidden } from '$lib/db/characterSnapshots';
import { getUserDb } from '$lib/db/userDb';
import { characterRanks } from '$lib/db/playerCollection';
import { MIN_RANKED } from '$lib/server/characterCommunity';
import { canRenderName, cardFacts, renderCharacterCard } from '$lib/server/og/characterCard';
import { logServerWarn } from '$lib/server/logger';
import { SITE_LOGO } from '$lib/seo';

const HEADERS = {
	'Content-Type': 'image/png',
	// The page links the image with ?v=<last update>, so a new copy gets a new URL.
	'Cache-Control': 'public, max-age=86400'
};

/**
 * GET /character/<region>/<realm>/<name>/card.png
 * Share image for link previews. Uses only the stored copy of the character,
 * so link-preview bots never cause Battle.net calls. Without a stored copy, or
 * with a name the bundled fonts can't draw, it redirects to the site logo.
 */
export const GET: RequestHandler = async ({ params, request, platform }) => {
	const key = characterKeyFrom(params.region, params.realm, params.name);
	if (!key) error(404, 'Not Found');

	// One connection for every query of this request: connecting costs more CPU than the queries.
	const db = getUserDb();

	// Checked before the cache so hiding a page also stops its image at once.
	if (await isCharacterHidden(key, db)) error(404, 'Not Found');

	const cache = platform?.caches?.default;
	const cached = await cache?.match(request).catch(() => undefined);
	if (cached) return cached;
	const profile = await loadCharacterProfile(key, { storedOnly: true, db });
	if (!profile || !canRenderName(profile.data.armory.name)) redirect(302, SITE_LOGO);

	const { armory, score, hasMythicPlus } = profile.data;
	let ranks = null;
	if (hasMythicPlus && score > 0) {
		try {
			const spec =
				armory.characterClass && armory.activeSpec
					? { className: armory.characterClass, specName: armory.activeSpec }
					: null;
			const found = await characterRanks(key, score, spec, db);
			if (found.realm.of > MIN_RANKED) ranks = found;
		} catch (err) {
			logServerWarn('character/card', 'ranks failed', err);
		}
	}

	const png = await renderCharacterCard(cardFacts(profile, ranks));
	const response = new Response(png as BodyInit, { headers: HEADERS });
	if (cache) {
		const put = cache.put(request, response.clone()).catch(() => undefined);
		platform?.context?.waitUntil(put);
	}
	return response;
};
