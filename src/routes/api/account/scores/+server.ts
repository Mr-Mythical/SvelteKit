import type { RequestHandler } from './$types';
import { apiOk } from '$lib/server/apiResponses';
import { requireSession } from '$lib/server/requireSession';
import { refreshAccountScores } from '$lib/server/accountScores';
import type { RefreshProgress } from '$lib/server/guildService';
import { handleApiError } from '$lib/server/logger';

/**
 * POST /api/account/scores  { asked?: boolean }
 *
 * Looks up the next small batch of the signed-in account's characters on
 * Battle.net. Gradient Grinder calls it until `remaining` is 0, reloading
 * between calls, so the scores fill in while the player watches. `asked` is
 * set when the player pressed the refresh button.
 */
export const POST: RequestHandler = async ({ locals, request }) => {
	const auth = await requireSession(locals);
	if ('response' in auth) return auth.response;

	let asked = false;
	try {
		asked = ((await request.json()) as { asked?: unknown } | null)?.asked === true;
	} catch {
		// No body: a refresh nobody asked for.
	}

	// refreshAccountScores counts Battle.net failures in `failed` itself, so
	// what reaches the catch is the database: say so, not "Battle.net is down".
	try {
		return apiOk<RefreshProgress>(await refreshAccountScores(auth.session.user.id, { asked }));
	} catch (error) {
		return handleApiError(
			'api/account/scores',
			error,
			'Could not refresh your scores. Try again shortly.',
			503
		);
	}
};
