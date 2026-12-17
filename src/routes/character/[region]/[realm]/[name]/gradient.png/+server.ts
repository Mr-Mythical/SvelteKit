import { error, redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { characterKeyFrom, loadCharacterProfile } from '$lib/server/characterProfile';
import { characterPath } from '$lib/calculations/characterProfile';
import { gradientBar } from '$lib/calculations/gradient';
import { isCharacterHidden } from '$lib/db/characterSnapshots';
import { getKnownCharacter } from '$lib/db/playerCollection';
import { getUserDb } from '$lib/db/userDb';
import { keptResponse } from '$lib/server/edgeCache';
import { keptKey } from '$lib/server/keptKey';
import { canRenderName } from '$lib/server/og/characterCard';
import {
	gradientCardFacts,
	gradientCardKey,
	renderGradientCard
} from '$lib/server/og/gradientCard';
import { loadCharacterAccount } from '$lib/server/publicProfile';
import { getScoreTiersWithin } from '$lib/server/raiderioSeason';
import { realmName } from '$lib/server/siteSearch';
import { getClassColor } from '$lib/ui/classColors';

/**
 * What the visitor gets. 'private' matters: the Cloudflare adapter's worker
 * stores every GET answer without private, no-cache or no-store in the edge
 * cache under the request's address, and answers later requests from there
 * before this route runs. A hidden page or a private profile would then keep
 * its image for a day. Browsers and link-preview bots may still keep it for a
 * day: the page links the image with ?v=<the scores>, so another gradient
 * gets another address.
 */
const CLIENT_CACHE = 'private, max-age=86400';
/** On the copy this route keeps itself: Cloudflare's cache refuses to store private responses. */
const KEPT_CACHE = 'public, max-age=86400';

function png(body: BodyInit, cacheControl: string): Response {
	return new Response(body, {
		headers: { 'Content-Type': 'image/png', 'Cache-Control': cacheControl }
	});
}

/** The image is kept for a day, so it is worth a longer wait for the colours than a page gets. */
const SCORE_COLOURS_WAIT_MS = 1500;

/**
 * GET /character/<region>/<realm>/<name>/gradient.png
 * Share image for the page's gradient link (`?gradient`): the character and
 * the gradient of the account it is on. Uses only stored data, so link-preview
 * bots never cause Battle.net calls: the stored page, else what leaderboards
 * and rosters told the site about the character. Read as a visitor: when the
 * player made their profile private, never signed in here, or there is no
 * score or colour scale to draw, it redirects to the character's own share image.
 *
 * A finished image is kept under a key made from what it shows, so a change of
 * a score or of Raider.IO's colours gets a new one. The key is signed with the
 * server's secret (keptKey), so no visitor can ask for the kept copy directly
 * and skip the hidden and private checks; without a secret nothing is kept.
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
	let character: { name: string; realm: string; className: string | null } | null = null;
	if (profile) {
		const { armory } = profile.data;
		character = { name: armory.name, realm: armory.realm, className: armory.characterClass };
	} else {
		// A main nobody opened yet: Gradient Grinder looked its score up, but
		// stored no page for it.
		const known = await getKnownCharacter(key, db).catch(() => null);
		if (known) {
			character = {
				name: known.displayName,
				realm: realmName(key.region, key.realm),
				className: known.className
			};
		}
	}
	if (!character) redirect(302, fallback);

	// As a visitor sees it: nothing for a private profile.
	const account = await loadCharacterAccount(key, character.name, { viewerId: null, db });
	const bar = gradientBar(scoreTiers);
	const facts =
		account &&
		bar &&
		gradientCardFacts(
			{
				eyebrow: `${key.region.toUpperCase()} · ${character.realm}`,
				name: character.name,
				classColor: getClassColor(character.className, '#fffaf5')
			},
			account.scores,
			bar
		);
	if (!facts) redirect(302, fallback);

	// Read only after the hidden and private checks above.
	const kept = await keptKey(url, 'gradient', gradientCardKey(facts));
	const cache = kept ? platform?.caches?.default : undefined;
	const cached = kept ? await keptResponse(cache, kept) : undefined;
	// The kept copy says 'public'; the visitor's copy must not.
	if (cached) {
		cached.headers.set('Cache-Control', CLIENT_CACHE);
		return cached;
	}

	// After the cache: checking a name loads the font files, which only a new image needs.
	if (!canRenderName(character.name)) redirect(302, fallback);

	const image = (await renderGradientCard(facts)) as BodyInit;
	if (cache && kept) {
		// Its own copy of the bytes, with the header the cache accepts.
		const put = cache.put(kept, png(image, KEPT_CACHE)).catch(() => undefined);
		platform?.ctx?.waitUntil(put);
	}
	return png(image, CLIENT_CACHE);
};
