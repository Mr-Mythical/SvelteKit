import { error, redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { characterKeyFrom, loadCharacterProfile } from '$lib/server/characterProfile';
import { characterPath } from '$lib/calculations/characterProfile';
import { gradientBar } from '$lib/calculations/gradient';
import { isCharacterHidden } from '$lib/db/characterSnapshots';
import { getKnownCharacter } from '$lib/db/playerCollection';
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
import { realmName } from '$lib/server/siteSearch';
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
 * bots never cause Battle.net calls: the stored page, else what leaderboards
 * and rosters told the site about the character. Read as a visitor: when the
 * player made their profile private, never signed in here, or there is no
 * score or colour scale to draw, it redirects to the character's own share image.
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
	if (!character || !canRenderName(character.name)) redirect(302, fallback);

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
