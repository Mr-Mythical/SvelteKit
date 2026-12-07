import type { Actions, PageServerLoad } from './$types';
import { fail } from '@sveltejs/kit';
import { getLinkCode, redeemLinkCode } from '$lib/db/discordLinks';
import { recordUsageEvents } from '$lib/db/analytics';
import { logServerError } from '$lib/server/logger';

const CODE_PATTERN = /^[0-9a-f]{36}$/;

export const load: PageServerLoad = async ({ url, parent }) => {
	const code = url.searchParams.get('link') ?? '';
	if (!CODE_PATTERN.test(code)) return { status: 'invalid' as const };

	try {
		const pending = await getLinkCode(code);
		if (!pending) return { status: 'invalid' as const };
		const { session } = await parent();
		return {
			status: session?.user ? ('ready' as const) : ('signin' as const),
			discordUsername: pending.discordUsername
		};
	} catch (error) {
		logServerError('discord/link', 'failed to load link code', error);
		return { status: 'error' as const };
	}
};

export const actions: Actions = {
	default: async ({ url, locals }) => {
		const session = await locals.getSession?.();
		const userId = session?.user?.id;
		if (!userId) return fail(401, { message: 'Sign in with Battle.net first.' });

		const code = url.searchParams.get('link') ?? '';
		if (!CODE_PATTERN.test(code)) return fail(400, { message: 'This link is not valid.' });

		try {
			const linked = await redeemLinkCode(userId, code);
			if (!linked) {
				return fail(400, { message: 'This link has expired. Run /link in Discord again.' });
			}
			recordUsageEvents([{ event: 'discord_link', path: '/discord/link', label: '' }]).catch(
				(error) => logServerError('discord/link', 'failed to count link', error)
			);
			return { linked: true };
		} catch (error) {
			logServerError('discord/link', 'failed to redeem link code', error);
			return fail(500, { message: 'Could not link your account. Try again shortly.' });
		}
	}
};
