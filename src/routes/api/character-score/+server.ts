import type { RequestHandler } from './$types';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { blizzardScoreSource, resolveScore } from '$lib/server/scoreSources';
import { isRegion } from '$lib/calculations/regions';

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
 *   kept for 5 minutes (browser and edge) unless the null came from a failure.
 * - 400 standard `{ error }` envelope when params are missing or `region`
 *   is not one of them.
 *
 * @throws Never — provider/network errors are swallowed by each source and
 *         surfaced as a null score so the UI can render a fallback.
 */
export const GET: RequestHandler = async ({ url, setHeaders }) => {
	const name = url.searchParams.get('name')?.trim();
	const region = url.searchParams.get('region')?.toLowerCase().trim();
	const realm = url.searchParams.get('realm')?.trim();
	const debug = url.searchParams.get('debug') === '1';

	if (!name || !region || !realm || !isRegion(region)) {
		return apiError('Missing or invalid name/region/realm', 400);
	}

	const { result, attemptsBySource } = await resolveScore(SCORE_SOURCES, region, realm, name);

	// Kept for five minutes for a real answer: a score, Battle.net's 404 for a
	// character that does not exist, or its 200 for one with no rating this
	// season. Both the browser and Cloudflare's edge keep it: the adapter's
	// worker stores any public GET answer under its address. A null score from
	// an outage, a 429 or a timeout is not kept, so the score shows as soon as
	// Battle.net is back. The last attempt counts: a 200 whose body could not
	// be read is logged after it with no status.
	const lastStatus = attemptsBySource.blizzard.at(-1)?.status;
	const answered = result.score !== null || lastStatus === 404 || lastStatus === 200;
	setHeaders({ 'cache-control': answered ? 'public, max-age=300' : 'no-store' });

	if (debug) {
		return apiOk({
			...result,
			debug: { blizzardStatus: attemptsBySource.blizzard[0]?.status ?? null }
		});
	}

	return apiOk(result);
};
