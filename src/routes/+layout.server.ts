import type { ServerLoad } from '@sveltejs/kit';
import { getSupporterStatus } from '$lib/server/supporter';
import { logServerError } from '$lib/server/logger';

export const load: ServerLoad = async (event) => {
	const session = (await (event.locals.auth?.() ?? event.locals.getSession?.())) || null;

	// Supporters see no ads. Anonymous visitors skip the lookup entirely.
	let supporter = false;
	if (session?.user?.id) {
		try {
			supporter = await getSupporterStatus(session.user.id, (promise) =>
				event.platform?.context?.waitUntil(promise)
			);
		} catch (error) {
			logServerError('layout', 'failed to load supporter status', error);
		}
	}

	return { session, supporter };
};
