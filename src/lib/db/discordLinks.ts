import { and, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import { getUserDb } from './userDb';
import { discordLinkCodes, discordLinks, scoreGoals } from './userSchema';
import { dbOperation } from './_helpers';

const LINK_CODE_TTL_MS = 15 * 60 * 1000;

export interface DiscordLink {
	userId: string;
	discordUserId: string;
	remindersEnabled: boolean;
}

function randomCode(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(18));
	return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Create a one-time code for a Discord user, replacing any they already hold. */
export function createLinkCode(discordUserId: string, discordUsername: string): Promise<string> {
	return dbOperation('createLinkCode', async () => {
		const db = getUserDb();
		const now = new Date();
		await db
			.delete(discordLinkCodes)
			.where(
				or(eq(discordLinkCodes.discordUserId, discordUserId), lt(discordLinkCodes.expiresAt, now))
			);
		const code = randomCode();
		await db.insert(discordLinkCodes).values({
			code,
			discordUserId,
			discordUsername: discordUsername.slice(0, 64),
			expiresAt: new Date(now.getTime() + LINK_CODE_TTL_MS)
		});
		return code;
	});
}

export function getLinkCode(
	code: string
): Promise<{ discordUserId: string; discordUsername: string } | null> {
	return dbOperation('getLinkCode', async () => {
		const [row] = await getUserDb()
			.select()
			.from(discordLinkCodes)
			.where(and(eq(discordLinkCodes.code, code), gt(discordLinkCodes.expiresAt, new Date())));
		return row ? { discordUserId: row.discordUserId, discordUsername: row.discordUsername } : null;
	});
}

/**
 * Consume a code and link its Discord user to `userId`. A Discord account and
 * a site account each hold at most one link, so older links on either side are
 * replaced. Returns false when the code is unknown or expired.
 *
 * One transaction: when the new link cannot be stored, the code stays usable
 * and the links the two accounts had stay as they were.
 */
export function redeemLinkCode(userId: string, code: string): Promise<boolean> {
	return dbOperation('redeemLinkCode', () =>
		getUserDb().transaction(async (tx) => {
			const [row] = await tx
				.delete(discordLinkCodes)
				.where(and(eq(discordLinkCodes.code, code), gt(discordLinkCodes.expiresAt, new Date())))
				.returning();
			if (!row) return false;

			await tx
				.delete(discordLinks)
				.where(
					or(eq(discordLinks.userId, userId), eq(discordLinks.discordUserId, row.discordUserId))
				);
			await tx.insert(discordLinks).values({ userId, discordUserId: row.discordUserId });
			return true;
		})
	);
}

export function getLinkByDiscordUser(discordUserId: string): Promise<DiscordLink | null> {
	return dbOperation('getLinkByDiscordUser', async () => {
		const [row] = await getUserDb()
			.select()
			.from(discordLinks)
			.where(eq(discordLinks.discordUserId, discordUserId));
		return row ?? null;
	});
}

export function getLinkByUser(userId: string): Promise<DiscordLink | null> {
	return dbOperation('getLinkByUser', async () => {
		const [row] = await getUserDb()
			.select()
			.from(discordLinks)
			.where(eq(discordLinks.userId, userId));
		return row ?? null;
	});
}

/** Returns false when the Discord user has no link. */
export function setReminders(discordUserId: string, enabled: boolean): Promise<boolean> {
	return dbOperation('setReminders', async () => {
		const rows = await getUserDb()
			.update(discordLinks)
			.set({ remindersEnabled: enabled })
			.where(eq(discordLinks.discordUserId, discordUserId))
			.returning({ userId: discordLinks.userId });
		return rows.length > 0;
	});
}

export function unlinkDiscordUser(discordUserId: string): Promise<boolean> {
	return dbOperation('unlinkDiscordUser', async () => {
		const rows = await getUserDb()
			.delete(discordLinks)
			.where(eq(discordLinks.discordUserId, discordUserId))
			.returning({ userId: discordLinks.userId });
		return rows.length > 0;
	});
}

/**
 * Linked users due a reset message for `region`: reminders on, at least one
 * unreached goal in the region, and not yet messaged since `weekStart`.
 */
export function getUsersDueReminder(
	region: string,
	weekStart: Date,
	limit: number
): Promise<DiscordLink[]> {
	return dbOperation('getUsersDueReminder', () =>
		getUserDb()
			.select({
				userId: discordLinks.userId,
				discordUserId: discordLinks.discordUserId,
				remindersEnabled: discordLinks.remindersEnabled
			})
			.from(discordLinks)
			.where(
				and(
					eq(discordLinks.remindersEnabled, true),
					or(isNull(discordLinks.lastReminderAt), lt(discordLinks.lastReminderAt, weekStart)),
					sql`exists (select 1 from ${scoreGoals} where ${scoreGoals.userId} = ${discordLinks.userId} and ${scoreGoals.region} = ${region} and ${scoreGoals.achievedAt} is null)`
				)
			)
			.orderBy(discordLinks.linkedAt)
			.limit(limit)
	);
}

export function markReminderSent(userId: string, at: Date = new Date()): Promise<void> {
	return dbOperation('markReminderSent', async () => {
		await getUserDb()
			.update(discordLinks)
			.set({ lastReminderAt: at })
			.where(eq(discordLinks.userId, userId));
	});
}

/**
 * Claim this week's reminder for a user before messaging them: true only for
 * the call that moved the user past `weekStart`. Two weekly runs that overlap
 * can both read the same user as due, and only one of them should send.
 */
export function claimReminder(userId: string, weekStart: Date, at: Date): Promise<boolean> {
	return dbOperation('claimReminder', async () => {
		const rows = await getUserDb()
			.update(discordLinks)
			.set({ lastReminderAt: at })
			.where(
				and(
					eq(discordLinks.userId, userId),
					or(isNull(discordLinks.lastReminderAt), lt(discordLinks.lastReminderAt, weekStart))
				)
			)
			.returning({ userId: discordLinks.userId });
		return rows.length > 0;
	});
}

/**
 * Give back a claim whose message could not be sent, so the user is due again:
 * the reminder time goes to just before `weekStart`. Only the claim made at
 * `claimedAt` is given back; a newer one, from another run, is left alone.
 * Returns whether the claim was given back.
 */
export function releaseReminder(
	userId: string,
	weekStart: Date,
	claimedAt: Date
): Promise<boolean> {
	return dbOperation('releaseReminder', async () => {
		const rows = await getUserDb()
			.update(discordLinks)
			.set({ lastReminderAt: new Date(weekStart.getTime() - 1) })
			.where(and(eq(discordLinks.userId, userId), eq(discordLinks.lastReminderAt, claimedAt)))
			.returning({ userId: discordLinks.userId });
		return rows.length > 0;
	});
}
