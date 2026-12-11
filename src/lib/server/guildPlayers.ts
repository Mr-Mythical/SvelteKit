/**
 * The players behind a guild's members, for the guild page: accounts with a
 * character on the roster, unless their player made the profile private. One
 * database connection reads them; a guild none of whose members signed in
 * costs one query.
 */
import {
	buildGuildPlayers,
	privateOnRoster,
	type GuildPlayer
} from '$lib/calculations/guildPlayers';
import type { GuildKey } from '$lib/calculations/guildView';
import { buildProfiles } from '$lib/calculations/publicProfile';
import { statementChunks } from '$lib/db/_helpers';
import type { CharacterKey, UserDb } from '$lib/db/characterSnapshots';
import { knownScores, type KnownScore } from '$lib/db/playerCollection';
import { guildPlayerCharacters, hiddenAmong } from '$lib/db/publicProfiles';
import { getUserDb } from '$lib/db/userDb';
import { supporterBadges } from './supporterBadges';

type WaitUntil = (promise: Promise<unknown>) => void;

export interface GuildPlayers {
	/** Most characters in the guild first. */
	players: GuildPlayer[];
	/** The viewer has a character in the guild and is not listed, because their profile is private. */
	viewerPrivate: boolean;
}

/**
 * `roster` holds the keys of the guild's members as its page lists them
 * (`region:realm:name`, lowercase, hidden characters left out). With
 * `viewerId`, the signed-in viewer's own account is marked.
 */
export async function loadGuildPlayers(
	key: GuildKey,
	roster: ReadonlySet<string>,
	opts: { db?: UserDb; waitUntil?: WaitUntil; viewerId?: string | null } = {}
): Promise<GuildPlayers> {
	const db = opts.db ?? getUserDb();
	const rows = await guildPlayerCharacters(key, db);
	if (rows.length === 0) return { players: [], viewerPrivate: false };

	const keys: CharacterKey[] = rows.map((row) => ({
		region: row.region,
		realm: row.realmSlug,
		name: row.characterName.toLowerCase()
	}));
	// Read together: neither waits for the other.
	const [hidden, known] = await Promise.all([
		hiddenAmong(keys, db),
		Promise.all(statementChunks(keys).map((chunk) => knownScores(chunk, db)))
	]);
	const scores = new Map<string, KnownScore>(known.flatMap((chunk) => [...chunk]));
	const profiles = buildProfiles(rows, { hidden, scores });
	// Badges are looked up for the characters that can be shown only.
	const supporters = await supporterBadges(
		profiles.flatMap((profile) =>
			profile.public ? profile.characters.map((character) => character.key) : []
		),
		opts.waitUntil
	);

	return {
		players: buildGuildPlayers(profiles, {
			roster,
			supporters: new Set(supporters),
			viewerId: opts.viewerId
		}),
		viewerPrivate: privateOnRoster(profiles, roster, opts.viewerId)
	};
}
