import type { RequestHandler } from './$types';
import { redirect } from '@sveltejs/kit';
import { apiError } from '$lib/server/apiResponses';
import { requireSession } from '$lib/server/requireSession';
import { getPatreonConfig, patreonAuthorizeUrl } from '$lib/server/patreon';

/** GET /api/patreon/connect — send a signed-in user to Patreon to authorize. */
export const GET: RequestHandler = async ({ locals, url, cookies }) => {
	const auth = await requireSession(locals);
	if ('response' in auth) redirect(303, '/support');

	const config = getPatreonConfig();
	if (!config) return apiError('Patreon is not configured', 503);

	const state = crypto.randomUUID();
	cookies.set('patreon_oauth_state', state, {
		path: '/api/patreon',
		httpOnly: true,
		sameSite: 'lax',
		secure: url.protocol === 'https:',
		maxAge: 600
	});
	redirect(303, patreonAuthorizeUrl(config, url.origin, state), {
		external: ['https://www.patreon.com']
	});
};
