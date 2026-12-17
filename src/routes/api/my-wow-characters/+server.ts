import type { RequestHandler } from './$types';
import { getMyWowRoster } from '$lib/data/myWowRoster';
import { apiOk } from '$lib/server/apiResponses';
import { requireSession } from '$lib/server/requireSession';
import { handleApiError } from '$lib/server/logger';

export const GET: RequestHandler = async ({ locals, url }) => {
	const auth = await requireSession(locals);
	if ('response' in auth) return auth.response;

	try {
		const roster = await getMyWowRoster(auth.session.user.id, {
			refresh: url.searchParams.get('refresh') === '1'
		});
		return apiOk(roster);
	} catch (error) {
		// getMyWowRoster throws when the database cannot be read; the client
		// then shows an error rather than "no account linked".
		return handleApiError('api/my-wow-characters', error, 'Could not load your characters.');
	}
};
