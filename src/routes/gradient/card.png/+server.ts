import { redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { gradientBar } from '$lib/calculations/gradient';
import { parseScores } from '$lib/calculations/gradientView';
import {
	gradientCardFacts,
	gradientCardKey,
	renderGradientCard
} from '$lib/server/og/gradientCard';
import { keptResponse } from '$lib/server/edgeCache';
import { getScoreTiersWithin } from '$lib/server/raiderioSeason';
import { SITE_LOGO } from '$lib/seo';

const HEADERS = {
	'Content-Type': 'image/png',
	// The scores are in the address, so another gradient has another URL.
	'Cache-Control': 'public, max-age=86400'
};

/** The image is kept for a day, so it is worth a longer wait for the colours than a page gets. */
const SCORE_COLOURS_WAIT_MS = 1500;
/** Longest `scores` value read from a link, as on the page itself. */
const MAX_LINK_LENGTH = 400;

/**
 * GET /gradient/card.png?scores=3250,2900
 * Share image for a Gradient Grinder link: the gradient those scores make and
 * its score. It is drawn from the scores in the address alone, so it names
 * nobody and reads nothing from the database.
 *
 * A finished image is kept under a key made from what it shows, so the same
 * scores written another way share one copy and a change of Raider.IO's
 * colours gets a new one. Without scores or without the colours it redirects
 * to the site logo.
 */
export const GET: RequestHandler = async ({ url, platform }) => {
	const scores = parseScores(url.searchParams.get('scores')?.slice(0, MAX_LINK_LENGTH));
	if (scores.length === 0) redirect(302, SITE_LOGO);

	const bar = gradientBar(await getScoreTiersWithin(SCORE_COLOURS_WAIT_MS, platform));
	const facts = bar && gradientCardFacts(scores, bar);
	if (!facts) redirect(302, SITE_LOGO);

	const cache = platform?.caches?.default;
	const kept = `${url.origin}/gradient/card.png?k=${gradientCardKey(facts)}`;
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
