import type { Actions, PageServerLoad } from './$types';
import { fail } from '@sveltejs/kit';
import { getLinkCode, redeemLinkCode } from '$lib/db/discordLinks';
import { recordUsageEvents } from '$lib/db/analytics';
import { logServerError } from '$lib/server/logger';

const CODE_PATTERN = /^[0-9a-f]{36}$/;

export const load: PageServerLoad = async ({ url, parent }) => {
	// The one-time code is in this page's address, which ad scripts can read
	// and send on, so the layout can leave ads off this page.
	const noAds = true as const;
	const code = url.searchParams.get('link') ?? '';
	// No code, or one cut short when it was copied: not the same as an expired link.
	if (!CODE_PATTERN.test(code)) return { noAds, status: 'malformed' as const };

	try {
		const pending = await getLinkCode(code);
		if (!pending) return { noAds, status: 'expired' as const };
		const { session } = await parent();
		return {
			noAds,
			status: session?.user ? ('ready' as const) : ('signin' as const),
			discordUsername: pending.discordUsername
		};
	} catch (error) {
		logServerError('discord/link', 'failed to load link code', error);
		return { noAds, status: 'error' as const };
	}
};

export const actions: Actions = {
	default: async ({ url, locals, platform }) => {
		const session = await locals.getSession?.();
		const userId = session?.user?.id;
		if (!userId) return fail(401, { message: 'Sign in with Battle.net first.' });

		const code = url.searchParams.get('link') ?? '';
		if (!CODE_PATTERN.test(code)) {
			return fail(400, { message: 'This link is not complete. Run /link in Discord again.' });
		}

		try {
			const linked = await redeemLinkCode(userId, code);
			if (!linked) {
				return fail(400, { message: 'This link has expired. Run /link in Discord again.' });
			}
			const counted = recordUsageEvents([
				{ event: 'discord_link', path: '/discord/link', label: '' }
			]).catch((error) => logServerError('discord/link', 'failed to count link', error));
			// On Cloudflare the count must be registered or it is cancelled once we
			// respond. `ctx` is the adapter's current name, `context` its old one.
			const waitUntilCtx = platform?.ctx ?? platform?.context;
			if (waitUntilCtx?.waitUntil) waitUntilCtx.waitUntil(counted);
			else await counted;
			return { linked: true };
		} catch (error) {
			logServerError('discord/link', 'failed to redeem link code', error);
			return fail(500, { message: 'Could not link your account. Try again shortly.' });
		}
	}
};
