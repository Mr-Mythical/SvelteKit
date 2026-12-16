import { eq, sql } from 'drizzle-orm';
import { getUserDb } from './userDb';
import { sessions, userProfiles } from './userSchema';
import { dbOperation, rowsOf } from './_helpers';

/** What a sign-in writes to the account's profile row. */
export interface UserProfileInput {
	battletag?: string;
}

export function createOrUpdateUserProfile(userId: string, data: UserProfileInput): Promise<void> {
	return dbOperation('createOrUpdateUserProfile', async () => {
		const now = new Date();
		await getUserDb()
			.insert(userProfiles)
			.values({
				id: userId,
				battletag: data.battletag,
				lastSeenAt: now,
				updatedAt: now
			})
			.onConflictDoUpdate({
				target: userProfiles.id,
				set: {
					lastSeenAt: now,
					updatedAt: now,
					...(data.battletag && { battletag: data.battletag })
				}
			});
	});
}

/** The parts of an account's profile row that pages read. */
export interface UserProfile {
	preferences: unknown;
}

/**
 * The account's profile, or null before its first profile write. Only the
 * preferences are read: the row's other columns are never needed by a page.
 */
export function getUserProfile(userId: string): Promise<UserProfile | null> {
	return dbOperation('getUserProfile', async () => {
		const [profile] = await getUserDb()
			.select({ preferences: userProfiles.preferences })
			.from(userProfiles)
			.where(eq(userProfiles.id, userId))
			.limit(1);
		return profile ?? null;
	});
}

/**
 * Set one preference and keep the rest; null removes it. The profile row is
 * created when it is missing, so a choice is never lost because the sign-in's
 * own profile write failed or has not finished: a profile is public unless
 * its preferences say otherwise, and a "make it private" that changed no row
 * would leave it public.
 */
export function setUserPreference(userId: string, key: string, value: unknown): Promise<void> {
	return dbOperation('setUserPreference', async () => {
		const now = new Date();
		const added =
			value === null
				? sql`'{}'::jsonb`
				: sql`jsonb_build_object(${key}::text, ${JSON.stringify(value)}::jsonb)`;
		const preferences =
			value === null
				? sql`${userProfiles.preferences} - ${key}::text`
				: sql`${userProfiles.preferences} || excluded.preferences`;
		await getUserDb()
			.insert(userProfiles)
			.values({ id: userId, preferences: added, updatedAt: now })
			.onConflictDoUpdate({
				target: userProfiles.id,
				set: { preferences, updatedAt: now }
			});
	});
}

/**
 * Delete sign-in sessions that expired before `now`; resolves to how many.
 * Auth.js deletes an expired session only when its browser comes back with
 * it, so without this the sessions of browsers that never return stay
 * stored for good. One delete through the index on `expires`.
 */
export function deleteExpiredSessions(now: Date = new Date()): Promise<number> {
	return dbOperation('deleteExpiredSessions', async () => {
		// Counted in the database: the deleted rows' tokens never leave it.
		const [row] = rowsOf<{ n: number }>(
			await getUserDb().execute(sql`
				with deleted as (
					delete from ${sessions} where ${sessions.expires} < ${now.toISOString()}::timestamp
					returning 1
				)
				select count(*)::int as n from deleted
			`)
		);
		return Number(row?.n ?? 0);
	});
}
