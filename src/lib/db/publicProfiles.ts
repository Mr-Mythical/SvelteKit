/**
 * The accounts behind characters, for public profiles. A profile is public
 * unless its player's preferences say otherwise (PUBLIC_PROFILE_PREFERENCE in
 * user_profiles.preferences); nothing else marks it, so no table changes with
 * the setting. The queries return private accounts too: the profile rules in
 * `$lib/calculations/publicProfile` decide who a character belongs to before
 * they decide what may be shown.
 *
 * Characters are matched by Battle.net's own spelling of the name, which the
 * account's character list, guild rosters and character pages all carry. That
 * keeps the match independent of how the database lowercases letters outside
 * ASCII.
 */
import { and, eq, inArray, or } from 'drizzle-orm';
import { getUserDb, type UserDb } from './userDb';
import { characterHidden, guildMembers, userCharacters, userProfiles } from './userSchema';
import { dbOperation, statementChunks } from './_helpers';
import { lookupKey } from './accountLookups';
import type { CharacterKey } from './characterSnapshots';
import type { GuildKey } from '$lib/calculations/guildView';
import type { ProfileCharacterRow } from '$lib/calculations/publicProfile';

/** What an account's player chose (user_profiles.preferences). Null before its first profile write. */
export function getPreferences(userId: string, db: UserDb = getUserDb()): Promise<unknown | null> {
	return dbOperation('getPreferences', async () => {
		const [row] = await db
			.select({ preferences: userProfiles.preferences })
			.from(userProfiles)
			.where(eq(userProfiles.id, userId))
			.limit(1);
		return row ? row.preferences : null;
	});
}

/** The characters among `keys` whose owner hid their page, as `region:realm:name`. */
export function hiddenAmong(keys: CharacterKey[], db: UserDb = getUserDb()): Promise<Set<string>> {
	return dbOperation('hiddenAmong', async () => {
		const hidden = new Set<string>();
		const h = characterHidden;
		// A guild's players can have hundreds of characters between them.
		const chunks = statementChunks(
			keys.map(({ region, realm, name }) => ({ region, realm, name }))
		);
		for (const chunk of chunks) {
			const rows = await db
				.select({ region: h.region, realm: h.realm, name: h.name })
				.from(h)
				.where(
					or(
						...chunk.map((key) =>
							and(eq(h.region, key.region), eq(h.realm, key.realm), eq(h.name, key.name))
						)
					)
				);
			// The same key accountScores and the profile builder look states up by.
			for (const row of rows) hidden.add(lookupKey(row));
		}
		return hidden;
	});
}

const characterColumns = {
	userId: userProfiles.id,
	preferences: userProfiles.preferences,
	fetchedAt: userCharacters.fetchedAt,
	region: userCharacters.region,
	realmSlug: userCharacters.realmSlug,
	characterName: userCharacters.characterName,
	className: userCharacters.className,
	level: userCharacters.level
};

/**
 * Every character of the accounts that list this character. `name` is
 * Battle.net's spelling. Nothing for a character whose player never signed
 * in, which is most of them: that costs one query.
 */
export function characterAccountCharacters(
	character: { region: string; realm: string; name: string },
	db: UserDb = getUserDb()
): Promise<ProfileCharacterRow[]> {
	return dbOperation('characterAccountCharacters', async () => {
		const owners = db
			.select({ userId: userCharacters.userId })
			.from(userCharacters)
			.where(
				and(
					eq(userCharacters.region, character.region),
					eq(userCharacters.realmSlug, character.realm),
					eq(userCharacters.characterName, character.name)
				)
			);
		return db
			.select(characterColumns)
			.from(userProfiles)
			.innerJoin(userCharacters, eq(userCharacters.userId, userProfiles.id))
			.where(inArray(userProfiles.id, owners));
	});
}

/**
 * Every character of the accounts that have a character on this guild's
 * roster. Hidden characters and private accounts are among them: the profile
 * rules take them out.
 */
export function guildPlayerCharacters(
	key: GuildKey,
	db: UserDb = getUserDb()
): Promise<ProfileCharacterRow[]> {
	return dbOperation('guildPlayerCharacters', async () => {
		const players = db
			.selectDistinct({ userId: userCharacters.userId })
			.from(guildMembers)
			.innerJoin(
				userCharacters,
				and(
					eq(userCharacters.region, guildMembers.region),
					eq(userCharacters.realmSlug, guildMembers.realm),
					eq(userCharacters.characterName, guildMembers.displayName)
				)
			)
			.where(
				and(
					eq(guildMembers.region, key.region),
					eq(guildMembers.guildRealm, key.realm),
					eq(guildMembers.guildSlug, key.slug)
				)
			);
		return db
			.select(characterColumns)
			.from(userProfiles)
			.innerJoin(userCharacters, eq(userCharacters.userId, userProfiles.id))
			.where(inArray(userProfiles.id, players));
	});
}
