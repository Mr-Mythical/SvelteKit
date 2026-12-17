import type { Actions, PageServerLoad } from './$types';
import { fail } from '@sveltejs/kit';
import { BADGE_PREFERENCE, deletePatreonLink, getPatreonLink } from '$lib/db/patreonLinks';
import { getPreferences } from '$lib/db/publicProfiles';
import { setUserPreference } from '$lib/db/users';
import { getPatreonConfig } from '$lib/server/patreon';
import { checkSupporterStatus } from '$lib/server/supporter';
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
		const [link, preferences] = await Promise.all([
			getPatreonLink(session.user.id),
			getPreferences(session.user.id)
		]);
		return {
			...base,
			connected: !!link,
			isSupporter: link?.isSupporter ?? false,
			showBadge: badgeShown(preferences)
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
			const check = await checkSupporterStatus(link);
			// Patreon did not answer: nothing changed, and trying again later can work.
			if (check.kind === 'unavailable') {
				return fail(503, { message: 'Could not reach Patreon. Try again shortly.' });
			}
			forgetSupporterBadges();
			// Without a message the page would look the same as before the click.
			if (check.kind === 'unauthorized') {
				// Patreon revoked the site's access; retrying never fixes that, so the
				// page shows it as an error and offers no "Check again".
				return {
					rechecked: true,
					isSupporter: false,
					reconnect: true,
					message:
						'Patreon no longer lets this site read your pledge. Disconnect Patreon and connect it again.'
				};
			}
			if (check.isSupporter) return { rechecked: true, isSupporter: true };
			return {
				rechecked: true,
				isSupporter: false,
				message:
					'Patreon shows no active pledge on this account. If you just pledged, try again in a few minutes.'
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
