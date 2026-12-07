import type { RequestHandler } from './$types';
import { apiOk } from '$lib/server/apiResponses';
import { requireSession } from '$lib/server/requireSession';
import { handleApiError } from '$lib/server/logger';
import { loadAccountSummary } from '$lib/server/account';
import type { AccountSummary } from '$lib/account/types';

/** The signed-in account's characters, saved teams and guilds, for the profile menu. */
export const GET: RequestHandler = async ({ locals, setHeaders }) => {
	const auth = await requireSession(locals);
	if ('response' in auth) return auth.response;
	try {
		const summary = await loadAccountSummary(auth.session.user.id);
		setHeaders({ 'cache-control': 'private, no-store' });
		return apiOk<AccountSummary>(summary);
	} catch (error) {
		return handleApiError('api/account', error, 'Could not load your account.');
	}
};
