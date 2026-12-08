/**
 * The Gradient Grinder leaderboard: public profiles ranked by the gradient
 * their characters make. The database picks the profiles with the same rules
 * as everywhere else (`buildProfiles`: one profile per account, hidden
 * characters left out, the main as the player picked it, private profiles
 * never ranked) and works out their gradients; see `$lib/db/gradientLeaderboard`.
 * What is here orders the list and decides what may still be shown. Pure, so
 * it is tested without a database.
 */
import { gradientScore, type GradientBar } from './gradient';
import { isPublicProfile } from './publicProfile';

/** How many profiles the list keeps. */
export const LEADERBOARD_SIZE = 100;

export interface RankedProfile {
	userId: string;
	main: {
		region: string;
		/** Realm slug and name as page keys: lowercase. */
		realm: string;
		keyName: string;
		/** Battle.net's spelling. */
		name: string;
		className: string | null;
	};
	/** The characters with a score, highest first; names as page keys. */
	characters: { region: string; realm: string; name: string; score: number }[];
	/** Share of the bar, 0 to 1. */
	gradient: number;
}

const total = (profile: Pick<RankedProfile, 'characters'>) =>
	profile.characters.reduce((sum, character) => sum + character.score, 0);

/**
 * The order of the list: highest gradient first, then the higher scores
 * together, then by name. With a bar, each gradient is worked out again from
 * the characters, so the list and the page agree to the last digit.
 */
export function orderLeaderboard<T extends RankedProfile>(
	profiles: readonly T[],
	bar: GradientBar | null
): T[] {
	const worked = profiles.map((profile) =>
		bar
			? {
					...profile,
					gradient: gradientScore(
						bar,
						profile.characters.map((c) => c.score)
					)
				}
			: profile
	);
	return worked.sort(
		(a, b) =>
			b.gradient - a.gradient ||
			total(b) - total(a) ||
			a.main.name.localeCompare(b.main.name) ||
			a.userId.localeCompare(b.userId)
	);
}

/** Whether a stored entry may still be shown: the profile exists and is public. */
export function stillPublic(preferences: unknown, profileExists: boolean): boolean {
	return profileExists && isPublicProfile(preferences);
}
