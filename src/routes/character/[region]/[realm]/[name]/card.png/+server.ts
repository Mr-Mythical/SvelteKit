import { error, redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { characterKeyFrom, loadCharacterProfile } from '$lib/server/characterProfile';
import { isCharacterHidden } from '$lib/db/characterSnapshots';
import { getUserDb } from '$lib/db/userDb';
import { keptResponse } from '$lib/server/edgeCache';
import { canRenderName, cardFacts, renderCharacterCard } from '$lib/server/og/characterCard';
import { getScoreTiersWithin } from '$lib/server/raiderioSeason';
import { SITE_LOGO } from '$lib/seo';

const HEADERS = {
	'Content-Type': 'image/png',
	// The page links the image with ?v=<last update>, so a new copy gets a new URL.
	'Cache-Control': 'public, max-age=86400'
};

/** The image is kept for a day, so it is worth a longer wait for the score's colour than a page gets. */
const SCORE_COLOURS_WAIT_MS = 1500;

/**
 * GET /character/<region>/<realm>/<name>/card.png
 * Share image for link previews. Uses only the stored copy of the character,
 * so link-preview bots never cause Battle.net calls. Without a stored copy, or
 * with a name the bundled fonts can't draw, it redirects to the site logo.
 * The score is drawn in its Raider.IO colour, or in white when the colours
 * can't be loaded in time.
 */
export const GET: RequestHandler = async ({ params, request, platform }) => {
	const key = characterKeyFrom(params.region, params.realm, params.name);
	if (!key) error(404, 'Not Found');

	// One connection for every query of this request: connecting costs more CPU than the queries.
	const db = getUserDb();

	// Checked before the cache so hiding a page also stops its image at once.
	if (await isCharacterHidden(key, db)) error(404, 'Not Found');

	const cache = platform?.caches?.default;
	const cached = await keptResponse(cache, request);
	if (cached) return cached;
	const [profile, scoreTiers] = await Promise.all([
		loadCharacterProfile(key, { storedOnly: true, db }),
		getScoreTiersWithin(SCORE_COLOURS_WAIT_MS, platform)
	]);
	if (!profile || !canRenderName(profile.data.armory.name)) redirect(302, SITE_LOGO);

	const png = await renderCharacterCard(cardFacts(profile, scoreTiers));
	const response = new Response(png as BodyInit, { headers: HEADERS });
	if (cache) {
		const put = cache.put(request, response.clone()).catch(() => undefined);
		platform?.context?.waitUntil(put);
	}
	return response;
};
