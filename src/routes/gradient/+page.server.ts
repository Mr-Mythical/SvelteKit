import type { PageServerLoad } from './$types';
import { parseScores, scoresText } from '$lib/calculations/gradientView';
import { loadAccountScores, type ScoredCharacter } from '$lib/server/accountScores';
import { loadOwnProfile } from '$lib/server/account';
import { logServerError } from '$lib/server/logger';
import { sessionUserId } from '$lib/server/hiddenCharacter';

export interface GradientAccount {
	/** Highest score first. */
	characters: ScoredCharacter[];
	/** Characters waiting for a Battle.net check: the page starts one. */
	due: number;
	/** Characters Battle.net has not answered for yet. */
	unchecked: number;
	/** The oldest of the characters' last checks. */
	checkedAt: Date | null;
}

/**
 * The account's public profile: whether others see it, and the main whose
 * page shares the gradient (null when every character's page is hidden).
 * Null when it could not be loaded.
 */
export type GradientProfile = {
	public: boolean;
	main: { name: string; href: string } | null;
} | null;

/** Longest `scores` value read from a link. */
const MAX_LINK_LENGTH = 400;

/**
 * For everyone: the scores a shared link carries (`?scores=3250,2900`), as the
 * try-it field shows them ("3250, 2900"), or null when the link carries none.
 * Signed in: the account's characters with their scores (GradientAccount) and
 * its public profile (GradientProfile). The leaderboard comes from
 * +layout.server.ts.
 *
 * The page reloads this data after each batch of a score refresh
 * (`app:gradient`). Such a reload is a data request, and it reads the session
 * itself: `parent()` would run the layouts' loads (session, supporter status,
 * score colours, leaderboard) again on every reload. On a data request that
 * also runs the gradient layout (moving here from another page), the two share
 * one lookup, as hooks.server.ts (`shareSessionLookup`) makes every session
 * call of a request one. A full page load runs the layouts anyway, so it
 * takes the session from them.
 */
export const load: PageServerLoad = async ({ locals, depends, url, isDataRequest, parent }) => {
	depends('app:account');
	depends('app:gradient');
	const inLink = url.searchParams.get('scores')?.slice(0, MAX_LINK_LENGTH);
	const linked = scoresText(parseScores(inLink)) || null;
	const userId = isDataRequest
		? await sessionUserId(locals)
		: ((await parent()).session?.user?.id ?? null);
	if (!userId) {
		return {
			account: null as GradientAccount | null,
			loadFailed: false,
			linked,
			profile: null as GradientProfile
		};
	}
	const [loaded, profile] = await Promise.all([
		loadAccountScores(userId).then(
			(account: GradientAccount) => ({ account, loadFailed: false }),
			(error) => {
				logServerError('gradient', 'account scores failed to load', error);
				return { account: null as GradientAccount | null, loadFailed: true };
			}
		),
		loadOwnProfile(userId)
	]);
	const own: GradientProfile = profile && {
		public: profile.public,
		main: profile.main && { name: profile.main.name, href: profile.main.href }
	};
	return { ...loaded, linked, profile: own };
};
