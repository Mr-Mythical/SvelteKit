import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import type { Region } from '$lib/types/realms';
import { getUserDb } from '../../db/userDb';
import { userCharacters } from '../../db/userSchema';
import { dbOperation, statementChunks } from '../../db/_helpers';

export interface StoredCharacter {
	region: Region;
	realmSlug: string;
	realmName: string;
	characterName: string;
	level: number;
	className: string | null;
	raceName: string | null;
	faction: 'ALLIANCE' | 'HORDE' | null;
	guildName?: string | null;
	guildRealm?: string | null;
	guildRegion?: string | null;
	fetchedAt: Date;
}

/** Pass `db` to read on a connection the request already has open. */
export function getStoredCharacters(
	userId: string,
	db: ReturnType<typeof getUserDb> = getUserDb()
): Promise<StoredCharacter[]> {
	return dbOperation('getStoredCharacters', async () => {
		const rows = await db.select().from(userCharacters).where(eq(userCharacters.userId, userId));

		return rows.map((row) => ({
			region: row.region as StoredCharacter['region'],
			realmSlug: row.realmSlug,
			realmName: row.realmName,
			characterName: row.characterName,
			level: row.level,
			className: row.className,
			raceName: row.raceName,
			faction: row.faction as StoredCharacter['faction'],
			guildName: row.guildName ?? null,
			guildRealm: row.guildRealm ?? null,
			guildRegion: row.guildRegion ?? null,
			fetchedAt: row.fetchedAt
		}));
	});
}

export type CharacterUpsertInput = Omit<StoredCharacter, 'fetchedAt'>;

/**
 * Replace the stored roster for a user with the supplied list, after a
 * successful Battle.net fetch, so the DB mirrors the live roster (characters
 * deleted on the Battle.net side also disappear here).
 *
 * `regions` limits the replacement to the regions Battle.net answered for:
 * rows in any other region are left as they are, so a region that failed
 * this time keeps its characters (and their old `fetchedAt`). Every
 * character passed in must be in one of `regions`. Leave it out to replace
 * the whole roster.
 *
 * The rows are upserted and only then are the user's older rows in those
 * regions deleted. Deleting everything first and inserting after made two
 * overlapping refreshes (sign-in sync and a Refresh click, or two tabs) fail
 * on the unique index: the second DELETE does not see the rows the first
 * one has just inserted.
 */
export function replaceStoredCharacters(
	userId: string,
	characters: CharacterUpsertInput[],
	regions?: readonly Region[]
): Promise<void> {
	return dbOperation('replaceStoredCharacters', async () => {
		if (regions && regions.length === 0) return;
		const db = getUserDb();
		const now = new Date();
		const rows = characters.map((character) => ({
			userId,
			region: character.region,
			realmSlug: character.realmSlug,
			realmName: character.realmName,
			characterName: character.characterName,
			level: character.level,
			className: character.className,
			raceName: character.raceName,
			faction: character.faction,
			guildName: character.guildName ?? null,
			guildRealm: character.guildRealm ?? null,
			guildRegion: character.guildRegion ?? null,
			fetchedAt: now
		}));

		await db.transaction(async (tx) => {
			for (const chunk of statementChunks(rows)) {
				await tx
					.insert(userCharacters)
					.values(chunk)
					.onConflictDoUpdate({
						target: [
							userCharacters.userId,
							userCharacters.region,
							userCharacters.realmSlug,
							userCharacters.characterName
						],
						set: {
							realmName: sql`excluded.realm_name`,
							level: sql`excluded.level`,
							className: sql`excluded.class_name`,
							raceName: sql`excluded.race_name`,
							faction: sql`excluded.faction`,
							guildName: sql`excluded.guild_name`,
							guildRealm: sql`excluded.guild_realm`,
							guildRegion: sql`excluded.guild_region`,
							fetchedAt: sql`excluded.fetched_at`
						}
					});
			}

			// Rows this refresh wrote carry `now`; older ones are characters that
			// are gone. A later overlapping refresh writes a later time, so this
			// never deletes what it wrote.
			await tx
				.delete(userCharacters)
				.where(
					and(
						eq(userCharacters.userId, userId),
						lt(userCharacters.fetchedAt, now),
						regions ? inArray(userCharacters.region, [...regions]) : undefined
					)
				);
		});
	});
}
