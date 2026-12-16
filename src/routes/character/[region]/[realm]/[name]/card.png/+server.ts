import { error, redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { characterKeyFrom, loadCharacterProfile } from '$lib/server/characterProfile';
import { isCharacterHidden } from '$lib/db/characterSnapshots';
import { getUserDb } from '$lib/db/userDb';
import { keptResponse } from '$lib/server/edgeCache';
import { keptKey } from '$lib/server/keptKey';
import { canRenderName, cardFacts, renderCharacterCard } from '$lib/server/og/characterCard';
import { getScoreTiersWithin } from '$lib/server/raiderioSeason';
import { SITE_LOGO } from '$lib/seo';

/**
 * What the visitor gets. 'private' matters: the Cloudflare adapter's worker
 * stores every GET answer without private, no-cache or no-store in the edge
 * cache under the request's address, and answers later requests from there
 * before this route runs. A hidden page would then keep its image for a day.
 * Browsers and link-preview bots may still keep it for a day: the page links
 * the image with ?v=<last update>, so a new copy gets a new address.
 */
const CLIENT_CACHE = 'private, max-age=86400';
/** For a card drawn without the score's colour: asked again soon, to get it right. */
const SHORT_CLIENT_CACHE = 'private, max-age=60';
/** On the copy this route keeps itself: Cloudflare's cache refuses to store private responses. */
const KEPT_CACHE = 'public, max-age=86400';

/** The image is kept for a day, so it is worth a longer wait for the score's colour than a page gets. */
const SCORE_COLOURS_WAIT_MS = 1500;

function png(body: BodyInit | null, cacheControl: string): Response {
	return new Response(body, {
		headers: { 'Content-Type': 'image/png', 'Cache-Control': cacheControl }
	});
}

/**
 * GET /character/<region>/<realm>/<name>/card.png
 * Share image for link previews. Uses only the stored copy of the character,
 * so link-preview bots never cause Battle.net calls. Without a stored copy, or
 * with a name the bundled fonts can't draw, it redirects to the site logo.
 * The score is drawn in its Raider.IO colour, or in white when the colours
 * can't be loaded in time; such a card is not kept.
 */
export const GET: RequestHandler = async ({ params, url, platform }) => {
	const key = characterKeyFrom(params.region, params.realm, params.name);
	if (!key) error(404, 'Not Found');

	// One connection for every query of this request: connecting costs more CPU than the queries.
	const db = getUserDb();

	// Checked before the kept copy is read, so hiding a page also stops its image at once.
	if (await isCharacterHidden(key, db)) error(404, 'Not Found');

	// Never the request's own address, nor any other a visitor could ask for:
	// the adapter's worker answers from the cache by address before any route
	// runs, so a copy kept there would skip the hidden check above. Without a
	// key (no server secret) nothing is kept.
	const kept = await keptKey(url, 'card', url.searchParams.get('v') ?? '');
	const cache = kept ? platform?.caches?.default : undefined;
	const cached = kept ? await keptResponse(cache, kept) : undefined;
	// The kept copy says 'public'; the visitor's copy must not.
	if (cached) {
		cached.headers.set('Cache-Control', CLIENT_CACHE);
		return cached;
	}
	const [profile, scoreTiers] = await Promise.all([
		loadCharacterProfile(key, { storedOnly: true, db }),
		getScoreTiersWithin(SCORE_COLOURS_WAIT_MS, platform)
	]);
	if (!profile || !canRenderName(profile.data.armory.name)) redirect(302, SITE_LOGO);

	const image = (await renderCharacterCard(cardFacts(profile, scoreTiers))) as BodyInit;
	// Without the colours the score is white: not worth keeping for a day.
	if (!scoreTiers) return png(image, SHORT_CLIENT_CACHE);
	const response = png(image, CLIENT_CACHE);
	if (cache && kept) {
		// Its own copy of the bytes, with the header the cache accepts.
		const put = cache.put(kept, png(image, KEPT_CACHE)).catch(() => undefined);
		platform?.context?.waitUntil(put);
	}
	return response;
};
