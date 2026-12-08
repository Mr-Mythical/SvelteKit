import type { RequestHandler } from './$types';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { requireSession } from '$lib/server/requireSession';
import { parseJsonBody } from '$lib/server/requestBody';
import { handleApiError } from '$lib/server/logger';
import { setProfileVisibility } from '$lib/server/publicProfile';
import type { OwnProfile } from '$lib/calculations/publicProfile';

/**
 * POST /api/account/profile  { "public": true }
 *
 * Makes the signed-in player's profile (/profile/<BattleTag>) public or
 * private. It is public until they choose otherwise: public shows their
 * BattleTag, their max-level characters and their gradient to anyone, and on
 * the guild pages of their characters.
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
		const profile = await setProfileVisibility(auth.session.user.id, body.public);
		if (!profile) return apiError('Your BattleTag is not known yet. Sign in again.', 409);
		return apiOk<OwnProfile>(profile);
	} catch (error) {
		return handleApiError('api/account/profile', error, 'Could not save your profile setting.');
	}
};
