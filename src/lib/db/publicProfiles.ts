/**
 * Public profiles in the database. A profile is public unless its player's
 * preferences say otherwise (PUBLIC_PROFILE_PREFERENCE in
 * user_profiles.preferences); nothing else marks it, so no table changes with
 * the setting.
 *
 * Characters are matched to guild rosters by Battle.net's own spelling of the
 * name, which both the roster and the account's character list carry. That
 * keeps the match independent of how the database lowercases letters outside
 * ASCII.
 */
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { getUserDb } from './userDb';
import { characterHidden, guildMembers, userCharacters, userProfiles } from './userSchema';
import { dbOperation, statementChunks } from './_helpers';
import type { CharacterKey, UserDb } from './characterSnapshots';
import type { GuildKey } from '$lib/calculations/guildView';
import { PUBLIC_PROFILE_PREFERENCE } from '$lib/calculations/publicProfile';

export interface ProfileOwner {
	userId: string;
	/** As Battle.net writes it: "Thrall#1234". */
	battletag: string;
	preferences: unknown;
}

const ownerColumns = {
	userId: userProfiles.id,
	battletag: userProfiles.battletag,
	preferences: userProfiles.preferences
};

/**
 * The account a BattleTag belongs to. Capitals don't matter. When two
 * accounts carry the same BattleTag (one of them changed theirs since it was
 * last here), the one seen most recently wins.
 */
export function findProfileByBattletag(
	battletag: string,
	db: UserDb = getUserDb()
): Promise<ProfileOwner | null> {
	return dbOperation('findProfileByBattletag', async () => {
		const pick = (rows: { userId: string; battletag: string | null; preferences: unknown }[]) =>
			rows[0]?.battletag ? { ...rows[0], battletag: rows[0].battletag } : null;
		// Links are written with Battle.net's spelling, which the index covers.
		const exact = await db
			.select(ownerColumns)
			.from(userProfiles)
			.where(eq(userProfiles.battletag, battletag))
			.orderBy(desc(userProfiles.lastSeenAt))
			.limit(1);
		if (exact.length) return pick(exact);
		const anyCase = await db
			.select(ownerColumns)
			.from(userProfiles)
			.where(sql`lower(${userProfiles.battletag}) = lower(${battletag})`)
			.orderBy(desc(userProfiles.lastSeenAt))
			.limit(1);
		return pick(anyCase);
	});
}

/** The BattleTag and preferences of an account. Null before its first profile write. */
export function getProfileOwner(
	userId: string,
	db: UserDb = getUserDb()
): Promise<ProfileOwner | null> {
	return dbOperation('getProfileOwner', async () => {
		const [row] = await db
			.select(ownerColumns)
			.from(userProfiles)
			.where(eq(userProfiles.id, userId))
			.limit(1);
		return row?.battletag ? { ...row, battletag: row.battletag } : null;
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
			for (const row of rows) hidden.add(`${row.region}:${row.realm}:${row.name}`);
		}
		return hidden;
	});
}

export interface PlayerCharacterRow {
	userId: string;
	battletag: string;
	preferences: unknown;
	region: string;
	realmSlug: string;
	realmName: string;
	/** Battle.net's spelling. */
	characterName: string;
	className: string | null;
	level: number;
}

/**
 * A public profile, as `isPublicProfile` reads the same preferences: every
 * profile but one whose player stored `false`.
 */
const profileIsPublic = sql`(${userProfiles.preferences} -> ${PUBLIC_PROFILE_PREFERENCE}::text) is distinct from 'false'::jsonb`;

/**
 * Every character of the accounts that have a public profile and a character
 * on this guild's roster. Some of those characters can be hidden ones: the
 * caller takes them out.
 */
export function guildPlayerCharacters(
	key: GuildKey,
	db: UserDb = getUserDb()
): Promise<PlayerCharacterRow[]> {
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
			.innerJoin(userProfiles, eq(userProfiles.id, userCharacters.userId))
			.where(
				and(
					eq(guildMembers.region, key.region),
					eq(guildMembers.guildRealm, key.realm),
					eq(guildMembers.guildSlug, key.slug),
					profileIsPublic
				)
			);
		const rows = await db
			.select({
				userId: userProfiles.id,
				battletag: userProfiles.battletag,
				preferences: userProfiles.preferences,
				region: userCharacters.region,
				realmSlug: userCharacters.realmSlug,
				realmName: userCharacters.realmName,
				characterName: userCharacters.characterName,
				className: userCharacters.className,
				level: userCharacters.level
			})
			.from(userProfiles)
			.innerJoin(userCharacters, eq(userCharacters.userId, userProfiles.id))
			.where(inArray(userProfiles.id, players));
		return rows.flatMap((row) => (row.battletag ? [{ ...row, battletag: row.battletag }] : []));
	});
}
