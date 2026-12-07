import type { RequestHandler } from './$types';
import { redirect } from '@sveltejs/kit';
import { requireSession } from '$lib/server/requireSession';
import { logServerError } from '$lib/server/logger';
import { exchangePatreonCode, fetchPatreonIdentity, getPatreonConfig } from '$lib/server/patreon';
import { savePatreonLink } from '$lib/db/patreonLinks';
import { recordUsageEvents } from '$lib/db/analytics';
import { forgetSupporterBadges } from '$lib/server/supporterBadges';

/**
 * GET /api/patreon/callback — Patreon redirects here after authorization.
 * Always ends in a redirect to /support with the outcome in `?patreon=`.
 */
export const GET: RequestHandler = async ({ locals, url, cookies }) => {
	const expectedState = cookies.get('patreon_oauth_state');
	cookies.delete('patreon_oauth_state', { path: '/api/patreon' });

	const auth = await requireSession(locals);
	const config = getPatreonConfig();
	const code = url.searchParams.get('code');
	const state = url.searchParams.get('state');

	if ('response' in auth || !config) redirect(303, '/support?patreon=failed');
	if (!code || !state || !expectedState || state !== expectedState) {
		redirect(303, '/support?patreon=failed');
	}

	let outcome = 'failed';
	try {
		const tokens = await exchangePatreonCode(config, url.origin, code);
		const result = tokens ? await fetchPatreonIdentity(config, tokens.accessToken) : null;
		if (tokens && result?.kind === 'ok') {
			await savePatreonLink(auth.session.user.id, {
				...result.identity,
				accessToken: tokens.accessToken,
				refreshToken: tokens.refreshToken,
				tokenExpiresAt: tokens.expiresAt
			});
			forgetSupporterBadges();
			outcome = result.identity.isSupporter ? 'supporter' : 'linked';
			await recordUsageEvents([
				{
					event: 'patreon_linked',
					path: '/support',
					label: result.identity.isSupporter ? 'supporter' : 'not_supporter'
				}
			]).catch((error) => logServerError('api/patreon', 'failed to count link', error));
		}
	} catch (error) {
		logServerError('api/patreon', 'callback failed', error);
	}
	redirect(303, `/support?patreon=${outcome}`);
};
