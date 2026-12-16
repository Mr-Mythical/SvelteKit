import type { Actions, PageServerLoad } from './$types';
import { fail } from '@sveltejs/kit';
import { BADGE_PREFERENCE, deletePatreonLink, getPatreonLink } from '$lib/db/patreonLinks';
import { getUserProfile, setUserPreference } from '$lib/db/users';
import { getPatreonConfig } from '$lib/server/patreon';
import { refreshSupporterStatus } from '$lib/server/supporter';
import { badgeShown, forgetSupporterBadges } from '$lib/server/supporterBadges';
import { logServerError } from '$lib/server/logger';

const OUTCOMES = new Set(['supporter', 'linked', 'failed']);

export const load: PageServerLoad = async ({ parent, url }) => {
	const { session } = await parent();
	const outcome = url.searchParams.get('patreon');
	const base = {
		configured: getPatreonConfig() !== null,
		outcome: outcome && OUTCOMES.has(outcome) ? outcome : null
	};
	if (!session?.user?.id) return { ...base, connected: false, isSupporter: false, showBadge: true };

	try {
		const [link, profile] = await Promise.all([
			getPatreonLink(session.user.id),
			getUserProfile(session.user.id)
		]);
		return {
			...base,
			connected: !!link,
			isSupporter: link?.isSupporter ?? false,
			showBadge: badgeShown(profile?.preferences)
		};
	} catch (error) {
		logServerError('support', 'failed to load patreon link', error);
		return { ...base, connected: false, isSupporter: false, showBadge: true };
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
			const isSupporter = await refreshSupporterStatus(link);
			forgetSupporterBadges();
			if (isSupporter) return { rechecked: true, isSupporter };
			// Without a message the page would look the same as before the click.
			// refreshSupporterStatus returns false for three different reasons: no
			// pledge, Patreon not answering, and Patreon having revoked our access
			// (which retrying never fixes). It cannot yet say which, so the message
			// has to cover all three.
			return {
				rechecked: true,
				isSupporter,
				message:
					'Patreon shows no active pledge on this account. If you just pledged, try again in a few minutes. If it still shows none, disconnect Patreon and connect it again.'
			};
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
			forgetSupporterBadges();
			return { disconnected: true };
		} catch (error) {
			logServerError('support', 'disconnect failed', error);
			return fail(500, { message: 'Could not disconnect. Try again shortly.' });
		}
	},
	/** Show or hide the supporter badge on the account's characters. */
	badge: async ({ locals, request }) => {
		const session = await locals.getSession?.();
		if (!session?.user?.id) return fail(401, { message: 'Sign in first.' });
		const show = (await request.formData()).get('show') === 'true';
		try {
			// Shown is the default, so showing it again just removes the setting.
			await setUserPreference(session.user.id, BADGE_PREFERENCE, show ? null : false);
			forgetSupporterBadges();
			return { showBadge: show };
		} catch (error) {
			logServerError('support', 'badge setting failed', error);
			return fail(500, { message: 'Could not save that. Try again shortly.' });
		}
	}
};
