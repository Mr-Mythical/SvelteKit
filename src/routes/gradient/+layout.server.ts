import type { LayoutServerLoad } from './$types';
import { gradientBar } from '$lib/calculations/gradient';
import { loadGradientLeaderboard } from '$lib/server/gradientLeaderboard';

/**
 * The leaderboard of public profiles, with the viewer's own entry marked.
 *
 * Loaded here rather than in the page's load because the page reloads its own
 * data after each batch of a score refresh (`invalidate('app:gradient')`, up
 * to eight times). This load does not depend on that key, so those reloads
 * skip it: the list is rebuilt only every few hours, and reading it again
 * each time would cost database connections for the same rows.
 */
export const load: LayoutServerLoad = async ({ parent, platform }) => {
	const { session, scoreTiers } = await parent();
	return {
		leaderboard: await loadGradientLeaderboard({
			bar: gradientBar(scoreTiers),
			viewerId: session?.user?.id ?? null,
			waitUntil: (promise) => platform?.context?.waitUntil(promise)
		})
	};
};
