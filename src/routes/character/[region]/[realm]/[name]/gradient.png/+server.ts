import { error, redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { characterKeyFrom, loadCharacterProfile } from '$lib/server/characterProfile';
import { characterPath } from '$lib/calculations/characterProfile';
import { gradientBar } from '$lib/calculations/gradient';
import { isCharacterHidden } from '$lib/db/characterSnapshots';
import { getUserDb } from '$lib/db/userDb';
import { keptResponse } from '$lib/server/edgeCache';
import { canRenderName } from '$lib/server/og/characterCard';
import {
	gradientCardFacts,
	gradientCardKey,
	renderGradientCard
} from '$lib/server/og/gradientCard';
import { loadCharacterAccount } from '$lib/server/publicProfile';
import { getScoreTiersWithin } from '$lib/server/raiderioSeason';
import { getClassColor } from '$lib/ui/classColors';

const HEADERS = {
	'Content-Type': 'image/png',
	// The page links the image with ?v=<the scores>, so another gradient gets another URL.
	'Cache-Control': 'public, max-age=86400'
};

/** The image is kept for a day, so it is worth a longer wait for the colours than a page gets. */
const SCORE_COLOURS_WAIT_MS = 1500;

/**
 * GET /character/<region>/<realm>/<name>/gradient.png
 * Share image for the page's gradient link (`?gradient`): the character and
 * the gradient of the account it is on. Uses only stored data, so link-preview
 * bots never cause Battle.net calls. Read as a visitor: when the player made
 * their profile private, never signed in here, or there is no score or colour
 * scale to draw, it redirects to the character's own share image.
 *
 * A finished image is kept under a key made from what it shows, so a change of
 * a score or of Raider.IO's colours gets a new one.
 */
export const GET: RequestHandler = async ({ params, url, platform }) => {
	const key = characterKeyFrom(params.region, params.realm, params.name);
	if (!key) error(404, 'Not Found');
	const fallback = `${characterPath(key.region, key.realm, key.name)}/card.png`;

	// One connection for every query of this request: connecting costs more CPU than the queries.
	const db = getUserDb();
	// Checked before the cache so hiding a page also stops its image at once.
	if (await isCharacterHidden(key, db)) error(404, 'Not Found');

	const [profile, scoreTiers] = await Promise.all([
		loadCharacterProfile(key, { storedOnly: true, db }),
		getScoreTiersWithin(SCORE_COLOURS_WAIT_MS, platform)
	]);
	if (!profile || !canRenderName(profile.data.armory.name)) redirect(302, fallback);
	const { armory } = profile.data;

	// As a visitor sees it: nothing for a private profile.
	const account = await loadCharacterAccount(key, armory.name, { viewerId: null, db });
	const bar = gradientBar(scoreTiers);
	const facts =
		account &&
		bar &&
		gradientCardFacts(
			{
				eyebrow: `${key.region.toUpperCase()} · ${armory.realm}`,
				name: armory.name,
				classColor: getClassColor(armory.characterClass, '#fffaf5')
			},
			account.scores,
			bar
		);
	if (!facts) redirect(302, fallback);

	const cache = platform?.caches?.default;
	const kept = `${url.origin}${url.pathname}?k=${gradientCardKey(facts)}`;
	const cached = await keptResponse(cache, kept);
	if (cached) return cached;

	const png = await renderGradientCard(facts);
	const response = new Response(png as BodyInit, { headers: HEADERS });
	if (cache) {
		const put = cache.put(kept, response.clone()).catch(() => undefined);
		platform?.context?.waitUntil(put);
	}
	return response;
};
