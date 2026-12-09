import { eq, or, sql } from 'drizzle-orm';
import { getUserDb } from './userDb';
import { patreonLinks, userCharacters, userProfiles } from './userSchema';
import { dbOperation } from './_helpers';

/** Key in user_profiles.preferences: false when a supporter hides their badge. */
export const BADGE_PREFERENCE = 'showSupporterBadge';

export type PatreonLink = typeof patreonLinks.$inferSelect;

export function getPatreonLink(userId: string): Promise<PatreonLink | null> {
	return dbOperation('getPatreonLink', async () => {
		const [row] = await getUserDb()
			.select()
			.from(patreonLinks)
			.where(eq(patreonLinks.userId, userId));
		return row ?? null;
	});
}

export interface PatreonLinkInput {
	patreonUserId: string;
	patronStatus: string | null;
	isSupporter: boolean;
	accessToken: string;
	refreshToken: string | null;
	tokenExpiresAt: Date | null;
}

/**
 * Connect a Patreon account. One Patreon account backs at most one site
 * account. One transaction: a failed insert keeps the link the user had.
 */
export function savePatreonLink(userId: string, input: PatreonLinkInput): Promise<void> {
	return dbOperation('savePatreonLink', async () => {
		await getUserDb().transaction(async (tx) => {
			await tx
				.delete(patreonLinks)
				.where(
					or(eq(patreonLinks.userId, userId), eq(patreonLinks.patreonUserId, input.patreonUserId))
				);
			await tx.insert(patreonLinks).values({ userId, ...input, checkedAt: new Date() });
		});
	});
}

export function updatePatreonLink(
	userId: string,
	changes: Partial<
		Pick<
			PatreonLink,
			'patronStatus' | 'isSupporter' | 'accessToken' | 'refreshToken' | 'tokenExpiresAt'
		>
	>
): Promise<void> {
	return dbOperation('updatePatreonLink', async () => {
		await getUserDb()
			.update(patreonLinks)
			.set({ ...changes, checkedAt: new Date() })
			.where(eq(patreonLinks.userId, userId));
	});
}

export function deletePatreonLink(userId: string): Promise<void> {
	return dbOperation('deletePatreonLink', async () => {
		await getUserDb().delete(patreonLinks).where(eq(patreonLinks.userId, userId));
	});
}

export interface SupporterCharacter {
	userId: string;
	region: string;
	/** Realm slug. */
	realm: string;
	/** Lowercase. */
	name: string;
	/** When the pledge was last confirmed with Patreon. */
	checkedAt: Date;
}

/**
 * Characters on the Battle.net rosters of accounts whose pledge was active
 * when Patreon was last asked, at or after `since`. Supporters who turned the
 * badge off are left out.
 */
export function listSupporterCharacters(since: Date): Promise<SupporterCharacter[]> {
	return dbOperation('listSupporterCharacters', async () => {
		const result = await getUserDb().execute(sql`
			select pl."userId" as user_id, uc.region, uc.realm_slug,
				uc.character_name as name,
				(extract(epoch from pl.checked_at) * 1000)::float8 as checked_ms
			from ${patreonLinks} pl
			join ${userCharacters} uc on uc."userId" = pl."userId"
			left join ${userProfiles} up on up.id = pl."userId"
			where pl.is_supporter
				and pl.checked_at >= ${since.toISOString()}::timestamp
				and coalesce(up.preferences ->> ${BADGE_PREFERENCE}, 'true') <> 'false'
		`);
		const rows = (Array.isArray(result) ? result : (result as { rows: unknown[] }).rows) as {
			user_id: string;
			region: string;
			realm_slug: string;
			name: string;
			checked_ms: number;
		}[];
		return rows.map((row) => ({
			userId: row.user_id,
			region: row.region,
			realm: row.realm_slug,
			// Lowercased here, like every other character key: the database's
			// lower() may treat letters outside ASCII differently, and a key that
			// doesn't match would miss a hidden page.
			name: row.name.toLowerCase(),
			checkedAt: new Date(Number(row.checked_ms))
		}));
	});
}
