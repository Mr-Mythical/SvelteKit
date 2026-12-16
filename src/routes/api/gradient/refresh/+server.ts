import type { RequestHandler } from './$types';
import type { CharacterKey } from '$lib/db/characterSnapshots';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { characterKeyFrom } from '$lib/server/characterProfile';
import { refreshCharacterAccount, type CharacterAccountRefresh } from '$lib/server/publicProfile';
import { handleApiError } from '$lib/server/logger';
import { parseJsonBody } from '$lib/server/requestBody';
import { isBotUserAgent } from '$lib/bots';

/** The character the body names, or null when it names none. */
function parseRefreshBody(body: unknown): { key: CharacterKey; name: string } | null {
	const fields = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
	const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, 64) : '');
	const name = text(fields.name).trim();
	const key = characterKeyFrom(text(fields.region), text(fields.realm), name);
	return key ? { key, name } : null;
}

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
	// parseJsonBody caps the body at 32 KB (413 past that) before parsing it.
	const parsed = await parseJsonBody(request, parseRefreshBody, {
		invalidMessage: 'Unknown character'
	});
	if (parsed instanceof Response) return parsed;
	const { key, name } = parsed;

	try {
		const session = await locals.getSession?.();
		const refreshed = await refreshCharacterAccount(key, name, {
			viewerId: session?.user?.id ?? null
		});
		if (!refreshed) return apiError('No gradient for this character', 404);
		return apiOk<CharacterAccountRefresh>(refreshed);
	} catch (error) {
		// This also covers the session and the stored profile reads, so the
		// message does not blame Battle.net for what may be the database.
		return handleApiError(
			'api/gradient/refresh',
			error,
			'Could not refresh this account. Try again shortly.',
			503
		);
	}
};
