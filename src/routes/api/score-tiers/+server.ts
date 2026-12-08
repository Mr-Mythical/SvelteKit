import type { RequestHandler } from './$types';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { getScoreTiers } from '$lib/server/raiderioSeason';

/**
 * GET /api/score-tiers
 *
 * Raider.IO's colours for Mythic+ scores this season. Pages normally carry
 * them; this is for a page the server rendered before it had them (see
 * `$lib/ui/scoreTiers.svelte.ts`).
 *
 * Returns:
 * - 200 `[[score, 'rrggbb'], …]`, highest score first.
 * - 503 standard `{ error }` envelope when Raider.IO can't be reached and
 *   there is no earlier copy.
 */
export const GET: RequestHandler = async ({ platform, setHeaders }) => {
	const tiers = await getScoreTiers(platform);
	if (!tiers) return apiError('Score colours are not available right now', 503);

	// Raider.IO moves the colours slowly, over days.
	setHeaders({ 'cache-control': 'public, max-age=3600' });
	return apiOk(tiers);
};
