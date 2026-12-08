import type { PageServerLoad } from './$types';
import { parseScores, scoresText } from '$lib/calculations/gradientView';
import { loadAccountScores, type ScoredCharacter } from '$lib/server/accountScores';
import { loadOwnProfile } from '$lib/server/account';
import { gradientBar } from '$lib/calculations/gradient';
import { loadGradientLeaderboard } from '$lib/server/gradientLeaderboard';
import { logServerError } from '$lib/server/logger';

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

/** The main whose page shares the account's gradient; null when the profile is private or has no main. */
export type GradientShare = { name: string; href: string } | null;

/** Longest `scores` value read from a link. */
const MAX_LINK_LENGTH = 400;

/**
 * Signed in: the account's characters with their scores, and the main whose
 * page shares the gradient. For everyone: the
 * scores a shared link carries (`?scores=3250,2900`), as the try-it field
 * shows them ("3250, 2900"). Null when the link carries none. And the
 * leaderboard of public profiles, with the viewer's own entry marked.
 */
export const load: PageServerLoad = async ({ parent, depends, url, platform }) => {
	depends('app:account');
	depends('app:gradient');
	const inLink = url.searchParams.get('scores')?.slice(0, MAX_LINK_LENGTH);
	const linked = scoresText(parseScores(inLink)) || null;
	const { session, scoreTiers } = await parent();
	const userId = session?.user?.id ?? null;
	const leaderboard = loadGradientLeaderboard({
		bar: gradientBar(scoreTiers),
		viewerId: userId,
		waitUntil: (promise) => platform?.context?.waitUntil(promise)
	});
	if (!userId) {
		return {
			account: null as GradientAccount | null,
			loadFailed: false,
			linked,
			share: null as GradientShare,
			leaderboard: await leaderboard
		};
	}
	const [loaded, profile, board] = await Promise.all([
		loadAccountScores(userId).then(
			(account: GradientAccount) => ({ account, loadFailed: false }),
			(error) => {
				logServerError('gradient', 'account scores failed to load', error);
				return { account: null as GradientAccount | null, loadFailed: true };
			}
		),
		loadOwnProfile(userId),
		leaderboard
	]);
	const share: GradientShare =
		profile?.public && profile.main ? { name: profile.main.name, href: profile.main.href } : null;
	return { ...loaded, linked, share, leaderboard: board };
};
