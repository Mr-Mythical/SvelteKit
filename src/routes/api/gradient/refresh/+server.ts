import type { RequestHandler } from './$types';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { characterKeyFrom } from '$lib/server/characterProfile';
import { refreshCharacterAccount, type CharacterAccountRefresh } from '$lib/server/publicProfile';
import { logServerError } from '$lib/server/logger';
import { isBotUserAgent } from '$lib/bots';

/**
 * POST /api/gradient/refresh  { region, realm, name }
 *
 * Looks up the next small batch of the characters on this character's
 * account on Battle.net, and answers with the account's gradient as it is
 * then. A character page calls it while its account has characters waiting
 * for a check. `name` is Battle.net's spelling, as the page has it.
 *
 * A character whose player never signed in, a hidden one and one on a
 * private profile all answer the same: 404, except to the profile's owner.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	// Crawlers that run scripts would otherwise spend the Battle.net budget.
	if (isBotUserAgent(request.headers.get('user-agent'))) {
		return apiError('Not available to crawlers', 403);
	}
	let body: Record<string, unknown> | null = null;
	try {
		body = (await request.json()) as Record<string, unknown> | null;
	} catch {
		// Handled below.
	}
	const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, 64) : '');
	const name = text(body?.name).trim();
	const key = characterKeyFrom(text(body?.region), text(body?.realm), name);
	if (!key) return apiError('Unknown character', 400);

	try {
		const session = await locals.getSession?.();
		const refreshed = await refreshCharacterAccount(key, name, {
			viewerId: session?.user?.id ?? null
		});
		if (!refreshed) return apiError('No gradient for this character', 404);
		return apiOk<CharacterAccountRefresh>(refreshed);
	} catch (error) {
		logServerError('gradient/refresh', 'lookups failed', error);
		return apiError('Battle.net is not responding right now', 503);
	}
};
