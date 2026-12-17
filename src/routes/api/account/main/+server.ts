import type { RequestHandler } from './$types';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { requireSession } from '$lib/server/requireSession';
import { parseJsonBody } from '$lib/server/requestBody';
import { handleApiError } from '$lib/server/logger';
import { MAIN_PREFERENCE } from '$lib/account/preferences';
import { memberKey, parseMemberKey } from '$lib/calculations/teamPlan';
import { getStoredCharacters } from '$lib/data/myWow/userCharacters';
import { setUserPreference } from '$lib/db/users';

/**
 * POST /api/account/main  { "character": "eu:tarren-mill:thrall" }
 *
 * Picks the account's main: the character the home page shows, and the one
 * that stands for the account on its public profile. It must be one of the
 * account's own characters; `null` goes back to the highest score.
 */
export const POST: RequestHandler = async ({ locals, request }) => {
	const auth = await requireSession(locals);
	if ('response' in auth) return auth.response;

	const body = await parseJsonBody(request, (raw) => {
		const value = (raw as { character?: unknown } | null)?.character;
		if (value === null) return { character: null };
		if (typeof value !== 'string') return null;
		const parsed = parseMemberKey(value);
		return parsed ? { character: memberKey(parsed) } : null;
	});
	if (body instanceof Response) return body;

	try {
		const userId = auth.session.user.id;
		if (body.character !== null) {
			const own = await getStoredCharacters(userId);
			const keys = new Set(
				own.map((c) => memberKey({ region: c.region, realm: c.realmSlug, name: c.characterName }))
			);
			if (!keys.has(body.character)) return apiError('Not one of your characters', 400);
		}
		await setUserPreference(userId, MAIN_PREFERENCE, body.character);
		return apiOk({ main: body.character });
	} catch (error) {
		return handleApiError('api/account/main', error, 'Could not save your main character.');
	}
};
