/**
 * The players behind a guild's members: accounts with a public profile and a
 * character on the guild's roster. A guild page shows each one's gradient,
 * which of the roster's characters are theirs and how big the account is.
 * Pure, so it is tested without a database.
 */
import { characterPath } from './characterProfile';
import { profilePath } from './publicProfile';

export interface GuildPlayerCharacter {
	/** `region:realm:name`, lowercase: the key the guild leaderboard uses. */
	key: string;
	name: string;
	className: string | null;
	href: string;
	/** The latest Mythic+ score the site has, or null. */
	score: number | null;
}

export interface GuildPlayer {
	/** As Battle.net writes it: "Thrall#1234". */
	battletag: string;
	/** The player's profile page. */
	href: string;
	/**
	 * Whole Mythic+ scores of the characters the profile shows, highest first.
	 * The page works out the gradient from these with its own colour scale.
	 */
	scores: number[];
	/** Max-level characters the profile shows, with a score or without. */
	characters: number;
	/** Their characters on this guild's roster, highest score first. */
	here: GuildPlayerCharacter[];
	/** The main character they picked, when the profile shows it. */
	main: GuildPlayerCharacter | null;
	supporter: boolean;
	/** The viewer's own account. */
	you: boolean;
}

/** One character of an account that has a public profile. */
export interface PlayerCharacter {
	userId: string;
	battletag: string;
	/** The main the account picked, as `region:realm:name`, or null. */
	mainKey: string | null;
	region: string;
	realmSlug: string;
	/** Battle.net's spelling. */
	characterName: string;
	className: string | null;
}

const keyOf = (c: { region: string; realmSlug: string; characterName: string }) =>
	`${c.region}:${c.realmSlug}:${c.characterName}`.toLowerCase();

/**
 * The guild's players from every character of their accounts. Hidden
 * characters are left out everywhere, and so is an account none of whose
 * shown characters is on the roster. Players with the most characters here
 * come first; the page puts them in order of their gradient.
 */
export function buildGuildPlayers(
	characters: readonly PlayerCharacter[],
	opts: {
		/** Keys of the guild's members, as the leaderboard writes them. */
		roster: ReadonlySet<string>;
		/** Keys of characters whose owner hid their page. */
		hidden: ReadonlySet<string>;
		scores: ReadonlyMap<string, { score: number | null; className: string | null }>;
		/** Keys of characters that show a supporter badge. */
		supporters?: ReadonlySet<string>;
		/** The signed-in viewer's account, to mark their own row. */
		viewerId?: string | null;
	}
): GuildPlayer[] {
	const byAccount = new Map<string, PlayerCharacter[]>();
	for (const character of characters) {
		if (opts.hidden.has(keyOf(character))) continue;
		const list = byAccount.get(character.userId);
		if (list) list.push(character);
		else byAccount.set(character.userId, [character]);
	}

	const players: GuildPlayer[] = [];
	for (const account of byAccount.values()) {
		const href = profilePath(account[0].battletag);
		if (!href) continue;
		const shown: GuildPlayerCharacter[] = account
			.map((character) => {
				const key = keyOf(character);
				const known = opts.scores.get(key);
				return {
					key,
					name: character.characterName,
					className: character.className ?? known?.className ?? null,
					href: characterPath(character.region, character.realmSlug, character.characterName),
					score: known?.score && known.score > 0 ? Math.round(known.score) : null
				};
			})
			.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.name.localeCompare(b.name));
		const here = shown.filter((character) => opts.roster.has(character.key));
		if (here.length === 0) continue;
		const mainKey = account[0].mainKey?.toLowerCase();
		players.push({
			battletag: account[0].battletag,
			href,
			scores: shown.flatMap((character) => (character.score === null ? [] : [character.score])),
			characters: shown.length,
			here,
			main: (mainKey && shown.find((character) => character.key === mainKey)) || null,
			supporter: shown.some((character) => opts.supporters?.has(character.key)),
			you: Boolean(opts.viewerId) && account[0].userId === opts.viewerId
		});
	}
	return players.sort(
		(a, b) =>
			b.here.length - a.here.length ||
			(b.scores[0] ?? 0) - (a.scores[0] ?? 0) ||
			a.battletag.localeCompare(b.battletag)
	);
}
