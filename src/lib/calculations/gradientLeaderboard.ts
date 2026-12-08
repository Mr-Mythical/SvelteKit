/**
 * The Gradient Grinder leaderboard: public profiles ranked by the gradient
 * their characters make. The same profile rules as everywhere else
 * (`buildProfiles`): one profile per account, hidden characters left out,
 * the main as the player picked it. Private profiles are never ranked.
 * Pure, so it is tested without a database.
 */
import { gradientScore, type GradientBar } from './gradient';
import {
	buildProfiles,
	isPublicProfile,
	profileKeyOf,
	profileScores,
	type ProfileCharacterRow
} from './publicProfile';

/** How many profiles the list keeps. */
export const LEADERBOARD_SIZE = 100;

/** One account's character with the score the site has for it. */
export interface LeaderboardCharacterRow extends ProfileCharacterRow {
	score: number | null;
	/** The class the site knows from leaderboards and rosters, when the account's list has none. */
	knownClass: string | null;
}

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
	/** Whole scores, highest first. */
	scores: number[];
	/** Share of the bar, 0 to 1. */
	gradient: number;
}

/** The `limit` public profiles with the highest gradients, highest first. */
export function rankProfiles(
	rows: readonly LeaderboardCharacterRow[],
	hidden: ReadonlySet<string>,
	bar: GradientBar,
	limit = LEADERBOARD_SIZE
): RankedProfile[] {
	const scores = new Map<string, { score: number | null; className: string | null }>();
	for (const row of rows) {
		scores.set(profileKeyOf(row), { score: row.score, className: row.knownClass });
	}
	const ranked: RankedProfile[] = [];
	for (const profile of buildProfiles(rows, { hidden, scores })) {
		if (!profile.public) continue;
		const list = profileScores(profile);
		if (list.length === 0) continue;
		const [region, realm, keyName] = profile.main.key.split(':');
		ranked.push({
			userId: profile.userId,
			main: { region, realm, keyName, name: profile.main.name, className: profile.main.className },
			scores: list,
			gradient: gradientScore(bar, list)
		});
	}
	const total = (list: number[]) => list.reduce((sum, score) => sum + score, 0);
	return ranked
		.sort(
			(a, b) =>
				b.gradient - a.gradient ||
				total(b.scores) - total(a.scores) ||
				a.main.name.localeCompare(b.main.name) ||
				a.userId.localeCompare(b.userId)
		)
		.slice(0, limit);
}

/** Whether a stored entry may still be shown: the profile exists and is public. */
export function stillPublic(preferences: unknown, profileExists: boolean): boolean {
	return profileExists && isPublicProfile(preferences);
}
