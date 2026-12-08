/**
 * The players behind a guild's members: accounts with a public profile and a
 * character on the guild's roster. A guild page lists each one under their
 * main character, with their gradient, which of the roster's characters are
 * theirs and how big the account is. Pure, so it is tested without a
 * database.
 */
import { profileScores, type Profile, type ProfileCharacter } from './publicProfile';

export interface GuildPlayer {
	/** The character that stands for the player: the main they picked, else their highest score. */
	main: ProfileCharacter;
	/**
	 * Whole Mythic+ scores of the characters the profile shows, highest first.
	 * The page works out the gradient from these with its own colour scale.
	 */
	scores: number[];
	/** Max-level characters the profile shows, with a score or without. */
	characters: number;
	/** Their characters on this guild's roster, highest score first. */
	here: ProfileCharacter[];
	supporter: boolean;
	/** The viewer's own account. */
	you: boolean;
}

/**
 * The guild's players from the profiles of the accounts that list one of its
 * members. A private profile is left out, and so is one none of whose shown
 * characters is on the roster. Players with the most characters here come
 * first; the page puts them in order of their gradient.
 */
export function buildGuildPlayers(
	profiles: readonly Profile[],
	opts: {
		/** Keys of the guild's members, as the leaderboard writes them. */
		roster: ReadonlySet<string>;
		/** Keys of characters that show a supporter badge. */
		supporters?: ReadonlySet<string>;
		/** The signed-in viewer's account, to mark their own row. */
		viewerId?: string | null;
	}
): GuildPlayer[] {
	const players: GuildPlayer[] = [];
	for (const profile of profiles) {
		if (!profile.public) continue;
		const here = profile.characters.filter((character) => opts.roster.has(character.key));
		if (here.length === 0) continue;
		players.push({
			main: profile.main,
			scores: profileScores(profile),
			characters: profile.characters.length,
			here,
			supporter: profile.characters.some((character) => opts.supporters?.has(character.key)),
			you: Boolean(opts.viewerId) && profile.userId === opts.viewerId
		});
	}
	return players.sort(
		(a, b) =>
			b.here.length - a.here.length ||
			(b.scores[0] ?? 0) - (a.scores[0] ?? 0) ||
			a.main.name.localeCompare(b.main.name) ||
			a.main.key.localeCompare(b.main.key)
	);
}

/**
 * Whether this account has a character on the roster that the guild page
 * does not list, because its player made the profile private.
 */
export function privateOnRoster(
	profiles: readonly Profile[],
	roster: ReadonlySet<string>,
	userId: string | null | undefined
): boolean {
	if (!userId) return false;
	return profiles.some(
		(profile) =>
			profile.userId === userId &&
			!profile.public &&
			profile.characters.some((character) => roster.has(character.key))
	);
}
