import type { Actions, PageServerLoad } from './$types';
import { fail } from '@sveltejs/kit';
import { deletePatreonLink, getPatreonLink } from '$lib/db/patreonLinks';
import { getPatreonConfig } from '$lib/server/patreon';
import { refreshSupporterStatus } from '$lib/server/supporter';
import { logServerError } from '$lib/server/logger';

const OUTCOMES = new Set(['supporter', 'linked', 'failed']);

export const load: PageServerLoad = async ({ parent, url }) => {
	const { session } = await parent();
	const outcome = url.searchParams.get('patreon');
	const base = {
		configured: getPatreonConfig() !== null,
		outcome: outcome && OUTCOMES.has(outcome) ? outcome : null
	};
	if (!session?.user?.id) return { ...base, connected: false, isSupporter: false };

	try {
		const link = await getPatreonLink(session.user.id);
		return { ...base, connected: !!link, isSupporter: link?.isSupporter ?? false };
	} catch (error) {
		logServerError('support', 'failed to load patreon link', error);
		return { ...base, connected: false, isSupporter: false };
	}
};

export const actions: Actions = {
	/** Re-read the pledge now, for someone who just became a patron. */
	recheck: async ({ locals }) => {
		const session = await locals.getSession?.();
		if (!session?.user?.id) return fail(401, { message: 'Sign in first.' });
		try {
			const link = await getPatreonLink(session.user.id);
			if (!link) return fail(400, { message: 'Connect Patreon first.' });
			return { rechecked: true, isSupporter: await refreshSupporterStatus(link) };
		} catch (error) {
			logServerError('support', 'recheck failed', error);
			return fail(500, { message: 'Could not reach Patreon. Try again shortly.' });
		}
	},
	disconnect: async ({ locals }) => {
		const session = await locals.getSession?.();
		if (!session?.user?.id) return fail(401, { message: 'Sign in first.' });
		try {
			await deletePatreonLink(session.user.id);
			return { disconnected: true };
		} catch (error) {
			logServerError('support', 'disconnect failed', error);
			return fail(500, { message: 'Could not disconnect. Try again shortly.' });
		}
	}
};
