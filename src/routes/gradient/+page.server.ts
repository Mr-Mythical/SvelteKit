import type { PageServerLoad } from './$types';
import { parseScores, scoresText } from '$lib/calculations/gradientView';
import { loadAccountScores, type ScoredCharacter } from '$lib/server/accountScores';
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

/** Longest `scores` value read from a link. */
const MAX_LINK_LENGTH = 400;

/**
 * Signed in: the account's characters with their scores. For everyone: the
 * scores a shared link carries (`?scores=3250,2900`), as the try-it field
 * shows them ("3250, 2900"). Null when the link carries none.
 */
export const load: PageServerLoad = async ({ parent, depends, url }) => {
	depends('app:account');
	depends('app:gradient');
	const inLink = url.searchParams.get('scores')?.slice(0, MAX_LINK_LENGTH);
	const linked = scoresText(parseScores(inLink)) || null;
	const { session } = await parent();
	const userId = session?.user?.id;
	if (!userId) return { account: null as GradientAccount | null, loadFailed: false, linked };
	try {
		const account: GradientAccount = await loadAccountScores(userId);
		return { account, loadFailed: false, linked };
	} catch (error) {
		logServerError('gradient', 'account scores failed to load', error);
		return { account: null as GradientAccount | null, loadFailed: true, linked };
	}
};
