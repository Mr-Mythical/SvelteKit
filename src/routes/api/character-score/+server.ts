import type { RequestHandler } from './$types';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { blizzardScoreSource, resolveScore } from '$lib/server/scoreSources';
import { isRegion } from '$lib/calculations/regions';
import { characterKeyFrom } from '$lib/server/characterProfile';
import { hiddenFromVisitor, sessionUserId } from '$lib/server/hiddenCharacter';
import { handleApiError } from '$lib/server/logger';
import { isBotUserAgent } from '$lib/bots';

const SCORE_SOURCES = [blizzardScoreSource] as const;

/**
 * GET /api/character-score
 *
 * A character's Mythic+ score from Battle.net (request shaping lives in
 * `$lib/server/scoreSources`).
 *
 * Query: `name`, `region` (us|eu|kr|tw), `realm` (display name or slug),
 *        optional `debug=1` to include the per-attempt log.
 *
 * Returns:
 * - 200 `ScoreResult` (`source` is `'blizzard'`, or `null` without a score),
 *   kept for 5 minutes by the browser unless the null came from a failure.
 * - 400 standard `{ error }` envelope when params are missing or `region`
 *   is not one of them.
 * - 403 for crawlers and scripts, which would spend the site's Battle.net budget.
 * - 503 when the hidden-page check cannot be made: nothing is shown then.
 *
 * A character whose owner hid its page answers like one with no score to
 * everyone but its owner, as its page does. Because the answer depends on who
 * asks, it is `private`: a `public` answer would be kept in Cloudflare's cache
 * under its address and served to everyone, before this handler runs.
 *
 * Provider/network errors are swallowed by each source and surfaced as a null
 * score so the UI can render a fallback.
 */
export const GET: RequestHandler = async ({ url, request, locals, setHeaders }) => {
	if (isBotUserAgent(request.headers.get('user-agent'))) {
		return apiError('Not available to crawlers', 403);
	}
	const name = url.searchParams.get('name')?.trim();
	const region = url.searchParams.get('region')?.toLowerCase().trim();
	const realm = url.searchParams.get('realm')?.trim();
	const debug = url.searchParams.get('debug') === '1';

	if (!name || !region || !realm || !isRegion(region)) {
		return apiError('Missing or invalid name/region/realm', 400);
	}

	// The same key the character page uses, so a hidden page is found here
	// however the realm was spelt. No key means no character can match.
	const key = characterKeyFrom(region, realm, name);
	const noScore = { score: null, source: null };
	if (!key) return apiOk(noScore);
	// Checked before Battle.net, so a hidden character costs no Battle.net calls.
	try {
		if (await hiddenFromVisitor(key, () => sessionUserId(locals))) {
			setHeaders({ 'cache-control': 'private, max-age=300' });
			return apiOk(noScore);
		}
	} catch (error) {
		return handleApiError(
			'api/character-score',
			error,
			'Could not load this character. Try again shortly.',
			503
		);
	}

	const { result, attemptsBySource } = await resolveScore(SCORE_SOURCES, region, realm, name);

	// Kept for five minutes for a real answer: a score, Battle.net's 404 for a
	// character that does not exist, or its 200 for one with no rating this
	// season. Only the browser keeps it: a cache in front of the site could
	// store a public answer under its address and serve it to everyone, the
	// hidden check skipped, even after the owner hides the page. A null score from
	// an outage, a 429 or a timeout is not kept, so the score shows as soon as
	// Battle.net is back. The last attempt counts: a 200 whose body could not
	// be read is logged after it with no status.
	const lastStatus = attemptsBySource.blizzard.at(-1)?.status;
	const answered = result.score !== null || lastStatus === 404 || lastStatus === 200;
	setHeaders({ 'cache-control': answered ? 'private, max-age=300' : 'no-store' });

	if (debug) {
		return apiOk({
			...result,
			debug: { blizzardStatus: attemptsBySource.blizzard[0]?.status ?? null }
		});
	}

	return apiOk(result);
};
