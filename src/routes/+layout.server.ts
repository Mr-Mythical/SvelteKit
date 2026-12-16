import type { ServerLoad } from '@sveltejs/kit';
import { getSupporterStatus } from '$lib/server/supporter';
import { getScoreTiersWithin } from '$lib/server/raiderioSeason';
import { logServerError } from '$lib/server/logger';
import { publicSession } from '$lib/auth/publicSession';

/**
 * How long a page waits for the score colours when this worker has no copy
 * yet. A page that comes without them asks again from the browser (see
 * $lib/ui/scoreTiers.svelte.ts).
 */
const SCORE_COLOURS_WAIT_MS = 400;

export const load: ServerLoad = async (event) => {
	// Every page colours its Mythic+ scores. Started first, so it runs while
	// the session is looked up.
	const scoreTiers = getScoreTiersWithin(SCORE_COLOURS_WAIT_MS, event.platform);

	// Every page's HTML carries this, where any script on the page can read
	// it, so only the fields the app shows go out (never the session token or
	// the e-mail address), whatever the auth callback hands back.
	const session = publicSession(
		(await (event.locals.auth?.() ?? event.locals.getSession?.())) || null
	);

	// Supporters see no ads. Anonymous visitors skip the lookup entirely.
	let supporter = false;
	if (session?.user?.id) {
		try {
			supporter = await getSupporterStatus(session.user.id, (promise) =>
				(event.platform?.ctx ?? event.platform?.context)?.waitUntil(promise)
			);
		} catch (error) {
			logServerError('layout', 'failed to load supporter status', error);
		}
	}

	return { session, supporter, scoreTiers: await scoreTiers };
};
