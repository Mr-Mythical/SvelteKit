/**
 * The players behind a guild's members, for the guild page: accounts with a
 * character on the roster, unless their player made the profile private. One
 * database connection reads them; a guild none of whose members signed in
 * costs one query.
 */
import { preferredMain } from '$lib/account/preferences';
import { buildGuildPlayers, type GuildPlayer } from '$lib/calculations/guildPlayers';
import type { GuildKey } from '$lib/calculations/guildView';
import { isPublicProfile } from '$lib/calculations/publicProfile';
import { statementChunks } from '$lib/db/_helpers';
import { lookupKey } from '$lib/db/accountLookups';
import type { CharacterKey, UserDb } from '$lib/db/characterSnapshots';
import { knownScores, type KnownScore } from '$lib/db/playerCollection';
import { guildPlayerCharacters, hiddenAmong } from '$lib/db/publicProfiles';
import { getUserDb } from '$lib/db/userDb';
import { supporterBadges } from './supporterBadges';

type WaitUntil = (promise: Promise<unknown>) => void;

/**
 * `roster` holds the keys of the guild's members as its page lists them
 * (`region:realm:name`, lowercase, hidden characters left out). With
 * `viewerId`, the signed-in viewer's own account is marked.
 */
export async function loadGuildPlayers(
	key: GuildKey,
	roster: ReadonlySet<string>,
	opts: { db?: UserDb; waitUntil?: WaitUntil; viewerId?: string | null } = {}
): Promise<GuildPlayer[]> {
	const db = opts.db ?? getUserDb();
	// The query leaves private profiles out; the rule itself has the last word.
	const rows = (await guildPlayerCharacters(key, db)).filter((row) =>
		isPublicProfile(row.preferences)
	);
	if (rows.length === 0) return [];

	const keys: CharacterKey[] = rows.map((row) => ({
		region: row.region,
		realm: row.realmSlug,
		name: row.characterName.toLowerCase()
	}));
	const hidden = await hiddenAmong(keys, db);
	const scores = new Map<string, KnownScore>();
	for (const chunk of statementChunks(keys)) {
		for (const [character, known] of await knownScores(chunk, db)) scores.set(character, known);
	}
	const supporters = await supporterBadges(keys.map(lookupKey), opts.waitUntil);

	return buildGuildPlayers(
		rows.map((row) => ({ ...row, mainKey: preferredMain(row.preferences) })),
		{ roster, hidden, scores, supporters: new Set(supporters), viewerId: opts.viewerId }
	);
}
