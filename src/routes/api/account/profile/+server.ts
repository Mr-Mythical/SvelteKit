import type { RequestHandler } from './$types';
import { apiOk } from '$lib/server/apiResponses';
import { requireSession } from '$lib/server/requireSession';
import { parseJsonBody } from '$lib/server/requestBody';
import { handleApiError } from '$lib/server/logger';
import { setProfileVisibility } from '$lib/server/publicProfile';

/**
 * POST /api/account/profile  { "public": true }
 *
 * Makes the signed-in player's profile public or private. It is public until
 * they choose otherwise: their characters' pages then show the gradient of
 * the account and name its main character, and guild pages list the player
 * under that main. Private takes all of that away.
 */
export const POST: RequestHandler = async ({ locals, request }) => {
	const auth = await requireSession(locals);
	if ('response' in auth) return auth.response;

	const body = await parseJsonBody(request, (raw) => {
		const value = (raw as { public?: unknown } | null)?.public;
		return typeof value === 'boolean' ? { public: value } : null;
	});
	if (body instanceof Response) return body;

	try {
		return apiOk(await setProfileVisibility(auth.session.user.id, body.public));
	} catch (error) {
		return handleApiError('api/account/profile', error, 'Could not save your profile setting.');
	}
};
