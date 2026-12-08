import { error, redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { gradientBar } from '$lib/calculations/gradient';
import { battletagFromParam } from '$lib/calculations/publicProfile';
import { getUserDb } from '$lib/db/userDb';
import { loadPublicProfile } from '$lib/server/publicProfile';
import {
	gradientCardFacts,
	gradientCardKey,
	renderGradientCard
} from '$lib/server/og/gradientCard';
import { canRenderName } from '$lib/server/og/theme';
import { getScoreTiersWithin } from '$lib/server/raiderioSeason';
import { SITE_LOGO } from '$lib/seo';

const HEADERS = {
	'Content-Type': 'image/png',
	// The page links the image with ?v=<its gradient>, so a new gradient gets a new URL.
	'Cache-Control': 'public, max-age=86400'
};

/** The image is kept for a day, so it is worth a longer wait for the colours than a page gets. */
const SCORE_COLOURS_WAIT_MS = 1500;

/**
 * GET /profile/<Name>-<1234>/card.png
 * Share image for link previews: the BattleTag and the gradient of the
 * profile's characters. Only for a public profile, and with the stored
 * scores only, so link-preview bots never cause Battle.net calls.
 *
 * The profile is read on every request and a finished image is kept under a
 * key made from what it shows. So making a profile private or hiding a
 * character stops the old image at once, whatever ?v= says. Without the
 * colours, or with a name the bundled fonts can't draw, it redirects to the
 * site logo.
 */
export const GET: RequestHandler = async ({ params, url, platform }) => {
	const battletag = battletagFromParam(params.tag);
	if (!battletag) error(404, 'Not Found');

	// One connection for every query of this request: connecting costs more CPU than the queries.
	const db = getUserDb();
	const colours = getScoreTiersWithin(SCORE_COLOURS_WAIT_MS, platform);
	// As a visitor who is not signed in sees it: a private profile has no image, also for its owner.
	const profile = await loadPublicProfile(battletag, null, { db });
	if (!profile) error(404, 'Not Found');

	const bar = gradientBar(await colours);
	const facts = bar && gradientCardFacts(profile, bar);
	if (!facts || !canRenderName(facts.name)) redirect(302, SITE_LOGO);

	const cache = platform?.caches?.default;
	const kept = `${url.origin}${profile.path}/card.png?k=${gradientCardKey(facts)}`;
	const cached = await cache?.match(kept).catch(() => undefined);
	if (cached) return cached;

	const png = await renderGradientCard(facts);
	const response = new Response(png as BodyInit, { headers: HEADERS });
	if (cache) {
		const put = cache.put(kept, response.clone()).catch(() => undefined);
		platform?.context?.waitUntil(put);
	}
	return response;
};
