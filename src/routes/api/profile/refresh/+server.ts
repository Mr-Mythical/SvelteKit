import type { RequestHandler } from './$types';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { battletagFromParam, parseBattletag } from '$lib/calculations/publicProfile';
import { refreshProfileScores } from '$lib/server/publicProfile';
import type { RefreshProgress } from '$lib/server/guildService';
import { logServerError } from '$lib/server/logger';
import { isBotUserAgent } from '$lib/bots';

/**
 * POST /api/profile/refresh  { "battletag": "Thrall#1234" }
 *
 * Looks up the next small batch of a public profile's characters on
 * Battle.net. The profile page calls it until `remaining` is 0, reloading
 * between calls. A private profile answers like one that does not exist,
 * except to its owner.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	// Crawlers that run scripts would otherwise spend the Battle.net budget.
	if (isBotUserAgent(request.headers.get('user-agent'))) {
		return apiError('Not available to crawlers', 403);
	}
	let raw: unknown = null;
	try {
		raw = ((await request.json()) as { battletag?: unknown } | null)?.battletag;
	} catch {
		// Handled below.
	}
	const text = typeof raw === 'string' ? raw.slice(0, 64) : '';
	const parsed = parseBattletag(text) ?? parseBattletag(battletagFromParam(text));
	if (!parsed) return apiError('Unknown profile', 400);

	try {
		const session = await locals.getSession?.();
		const progress = await refreshProfileScores(
			`${parsed.name}#${parsed.number}`,
			session?.user?.id ?? null
		);
		if (!progress) return apiError('No such profile', 404);
		return apiOk<RefreshProgress>(progress);
	} catch (error) {
		logServerError('profile/refresh', 'lookups failed', error);
		return apiError('Battle.net is not responding right now', 503);
	}
};
