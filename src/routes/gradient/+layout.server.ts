import type { LayoutServerLoad } from './$types';
import { gradientBar } from '$lib/calculations/gradient';
import { loadGradientLeaderboard } from '$lib/server/gradientLeaderboard';
import { getScoreTiersWithin } from '$lib/server/raiderioSeason';
import { requestSession } from '$lib/server/requestSession';

/** As long as the root layout waits for the score colours. */
const SCORE_COLOURS_WAIT_MS = 400;

/**
 * The leaderboard of public profiles, with the viewer's own entry marked.
 *
 * Loaded here rather than in the page's load because the page reloads its own
 * data after each batch of a score refresh (`invalidate('app:gradient')`, up
 * to eight times). This load does not depend on that key, so those reloads
 * skip it: the list is rebuilt only every few hours, and reading it again
 * each time would cost database connections for the same rows.
 *
 * On a full page load the root layout runs anyway, so the session and score
 * colours come from it. On a data request (moving to this page from another)
 * the root layout's data is kept in the browser and its load does not run
 * unless something asks for it, and `parent()` would ask: that is a session
 * lookup, a supporter lookup and the score colours, and the page would look
 * the session up a second time. So this load reads the session through
 * requestSession, which the page shares, and the colours itself.
 */
export const load: LayoutServerLoad = async ({ parent, platform, isDataRequest, locals }) => {
	const [session, scoreTiers] = isDataRequest
		? await Promise.all([
				requestSession(locals),
				getScoreTiersWithin(SCORE_COLOURS_WAIT_MS, platform)
			])
		: await parent().then((data) => [data.session, data.scoreTiers] as const);
	return {
		leaderboard: await loadGradientLeaderboard({
			bar: gradientBar(scoreTiers),
			viewerId: session?.user?.id ?? null,
			waitUntil: (promise) => platform?.context?.waitUntil(promise)
		})
	};
};
