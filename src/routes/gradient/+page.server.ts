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
 * Signed in: the account's characters with their scores, and its public
 * profile: whether it is public and the main whose page shares the gradient. For everyone: the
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
			profile: null as GradientProfile,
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
	const own: GradientProfile = profile && {
		public: profile.public,
		main: profile.main && { name: profile.main.name, href: profile.main.href }
	};
	return { ...loaded, linked, profile: own, leaderboard: board };
};
