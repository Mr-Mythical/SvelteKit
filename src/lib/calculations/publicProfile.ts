/**
 * A player's public profile is their main character. Its page stands for the
 * account: guild pages list the player under it, and each character of the
 * account shows the account's gradient with a link to it. The main is the
 * character the player picked, else the highest Mythic+ score they have.
 *
 * A profile is public unless its player makes it private, and a character
 * whose page the player hid is never part of one. Nothing here names the
 * player's BattleTag. Pure, so it is tested without a database.
 */
import { mainAmong, preferredMain } from '$lib/account/preferences';
import { characterPath } from './characterProfile';

/**
 * Key in user_profiles.preferences: what the player chose for their profile.
 * False keeps it private, true shows it, and an account that never chose has
 * no value, which shows it too.
 */
export const PUBLIC_PROFILE_PREFERENCE = 'publicProfile';

/**
 * Whether a profile with these stored preferences is public: every profile is,
 * except one whose player made it private.
 */
export function isPublicProfile(preferences: unknown): boolean {
	if (!preferences || typeof preferences !== 'object') return true;
	return (preferences as Record<string, unknown>)[PUBLIC_PROFILE_PREFERENCE] !== false;
}

/** One character of a profile. */
export interface ProfileCharacter {
	/** `region:realm:name`, lowercase: the key leaderboards and team links use. */
	key: string;
	name: string;
	className: string | null;
	href: string;
	/** The latest Mythic+ score the site has, as a whole number, or null. */
	score: number | null;
}

/** One stored character of an account, with what the account's player chose. */
export interface ProfileCharacterRow {
	userId: string;
	/** The account's stored preferences: its main and whether the profile is private. */
	preferences: unknown;
	/** When the account's characters were last read from Battle.net. */
	fetchedAt: Date;
	region: string;
	realmSlug: string;
	/** Battle.net's spelling. */
	characterName: string;
	className: string | null;
	level: number;
}

export interface Profile {
	userId: string;
	/** False when the player made it private: nobody else may be shown it. */
	public: boolean;
	/** The character that stands for the account. */
	main: ProfileCharacter;
	/** The characters it shows, highest score first, then highest level. Never empty. */
	characters: ProfileCharacter[];
}

export const profileKeyOf = (c: { region: string; realmSlug: string; characterName: string }) =>
	`${c.region}:${c.realmSlug}:${c.characterName}`.toLowerCase();

/**
 * The profiles these characters make, one for each account that has a
 * character to show. Private profiles are among them, marked: who may see
 * one is the caller's decision.
 *
 * A character two accounts list (it moved to another Battle.net account, and
 * the old one has not signed in since) counts for the account whose
 * characters were read last, so no character is in two profiles.
 */
export function buildProfiles(
	rows: readonly ProfileCharacterRow[],
	opts: {
		/** Keys of characters whose owner hid their page. */
		hidden: ReadonlySet<string>;
		scores: ReadonlyMap<string, { score: number | null; className: string | null }>;
	}
): Profile[] {
	const latest = new Map<string, ProfileCharacterRow>();
	for (const row of rows) {
		const key = profileKeyOf(row);
		const other = latest.get(key);
		const newer =
			!other ||
			row.fetchedAt.getTime() > other.fetchedAt.getTime() ||
			(row.fetchedAt.getTime() === other.fetchedAt.getTime() && row.userId < other.userId);
		if (newer) latest.set(key, row);
	}

	const byAccount = new Map<string, { key: string; row: ProfileCharacterRow }[]>();
	for (const [key, row] of latest) {
		if (opts.hidden.has(key)) continue;
		const list = byAccount.get(row.userId);
		if (list) list.push({ key, row });
		else byAccount.set(row.userId, [{ key, row }]);
	}

	const profiles: Profile[] = [];
	for (const [userId, account] of byAccount) {
		const characters = account
			.map(({ key, row }) => {
				const known = opts.scores.get(key);
				return {
					level: row.level,
					character: {
						key,
						name: row.characterName,
						className: row.className ?? known?.className ?? null,
						href: characterPath(row.region, row.realmSlug, row.characterName),
						score: known?.score && known.score > 0 ? Math.round(known.score) : null
					} satisfies ProfileCharacter
				};
			})
			.sort(
				(a, b) =>
					(b.character.score ?? -1) - (a.character.score ?? -1) ||
					b.level - a.level ||
					a.character.name.localeCompare(b.character.name) ||
					a.character.key.localeCompare(b.character.key)
			)
			.map(({ character }) => character);
		const { preferences } = account[0].row;
		const main = mainAmong(characters, preferredMain(preferences));
		if (!main) continue;
		profiles.push({ userId, public: isPublicProfile(preferences), main, characters });
	}
	return profiles;
}

/** Whole Mythic+ scores of a profile's characters, highest first: what its gradient is made of. */
export function profileScores(profile: Pick<Profile, 'characters'>): number[] {
	return profile.characters.flatMap((character) =>
		character.score === null ? [] : [character.score]
	);
}

/** The account a character is on, as that character's page shows it. */
export interface CharacterAccount {
	/**
	 * Whole Mythic+ scores of the characters the account shows, highest first.
	 * The page works out the gradient from these with its own colour scale.
	 */
	scores: number[];
	/** Max-level characters the account shows, with a score or without. */
	characters: number;
	/** The account's main: the character its player picked, else their highest score. */
	main: { name: string; className: string | null; href: string };
	/** This character is the main. */
	isMain: boolean;
	/** The viewer is the account's player. */
	owner: boolean;
	/** False only for the owner looking at a profile they made private. */
	public: boolean;
	/** Characters waiting for a Battle.net check: the page starts one. */
	due: number;
}

/** What a signed-in player's own profile is, for their account page. */
export interface OwnProfile {
	/** False when the player made it private. */
	public: boolean;
	/** The main the player picked, as `region:realm:name`. Null while their highest score stands in. */
	picked: string | null;
	/** The character that stands for the account, never one whose page is hidden. Null without one. */
	main: ProfileCharacter | null;
}

/** A signed-in player's own profile, from the characters stored for their account. */
export function ownProfileOf(
	userId: string,
	stored: readonly Omit<ProfileCharacterRow, 'userId' | 'preferences'>[],
	opts: {
		preferences: unknown;
		hidden: ReadonlySet<string>;
		scores: ReadonlyMap<string, { score: number | null; className: string | null }>;
	}
): OwnProfile {
	const [profile] = buildProfiles(
		stored.map((character) => ({ ...character, userId, preferences: opts.preferences })),
		opts
	);
	return {
		public: isPublicProfile(opts.preferences),
		picked: preferredMain(opts.preferences),
		main: profile?.main ?? null
	};
}
