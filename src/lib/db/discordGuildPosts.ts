/**
 * Discord channels that get a WoW guild's Mythic+ leaderboard after each
 * weekly reset: one guild per channel, a few channels per Discord server.
 */
import { and, asc, count, eq, isNull, lt, ne, or } from 'drizzle-orm';
import { getUserDb } from './userDb';
import { discordGuildPosts } from './userSchema';
import { dbOperation } from './_helpers';
import type { GuildKey } from '$lib/calculations/guildView';

/** Weekly guild posts one Discord server can have. */
export const MAX_POSTS_PER_SERVER = 5;

export interface GuildPost {
	channelId: string;
	discordGuildId: string;
	key: GuildKey;
	lastPostedWeek: Date | null;
	lastError: string | null;
}

function toPost(row: typeof discordGuildPosts.$inferSelect): GuildPost {
	return {
		channelId: row.channelId,
		discordGuildId: row.discordGuildId,
		key: { region: row.region, realm: row.guildRealm, slug: row.guildSlug },
		lastPostedWeek: row.lastPostedWeek,
		lastError: row.lastError
	};
}

/**
 * Post `key`'s leaderboard to a channel, replacing the guild the channel had.
 * The first post comes after the next reset: the current week counts as
 * posted.
 */
export function setGuildPost(
	post: { channelId: string; discordGuildId: string; key: GuildKey; createdBy: string },
	weekStart: Date,
	now: Date = new Date()
): Promise<'saved' | 'limit-reached'> {
	return dbOperation('setGuildPost', async () => {
		const db = getUserDb();
		const [others] = await db
			.select({ n: count() })
			.from(discordGuildPosts)
			.where(
				and(
					eq(discordGuildPosts.discordGuildId, post.discordGuildId),
					ne(discordGuildPosts.channelId, post.channelId)
				)
			);
		if ((others?.n ?? 0) >= MAX_POSTS_PER_SERVER) return 'limit-reached';

		const values = {
			discordGuildId: post.discordGuildId,
			region: post.key.region,
			guildRealm: post.key.realm,
			guildSlug: post.key.slug,
			createdBy: post.createdBy,
			createdAt: now,
			lastPostedWeek: weekStart,
			lastError: null
		};
		await db
			.insert(discordGuildPosts)
			.values({ channelId: post.channelId, ...values })
			.onConflictDoUpdate({ target: discordGuildPosts.channelId, set: values });
		return 'saved';
	});
}

/** Stop a channel's weekly post. Returns what it posted, or null if nothing. */
export function removeGuildPost(channelId: string): Promise<GuildPost | null> {
	return dbOperation('removeGuildPost', async () => {
		const [row] = await getUserDb()
			.delete(discordGuildPosts)
			.where(eq(discordGuildPosts.channelId, channelId))
			.returning();
		return row ? toPost(row) : null;
	});
}

/** Channels in a region not yet posted to for the week starting `weekStart`. */
export function dueGuildPosts(
	region: string,
	weekStart: Date,
	limit: number
): Promise<GuildPost[]> {
	return dbOperation('dueGuildPosts', async () => {
		const rows = await getUserDb()
			.select()
			.from(discordGuildPosts)
			.where(
				and(
					eq(discordGuildPosts.region, region),
					or(
						isNull(discordGuildPosts.lastPostedWeek),
						lt(discordGuildPosts.lastPostedWeek, weekStart)
					)
				)
			)
			.orderBy(asc(discordGuildPosts.createdAt))
			.limit(limit);
		return rows.map(toPost);
	});
}

/** Record this week's attempt, so each channel gets one try per week. */
export function markGuildPost(
	channelId: string,
	weekStart: Date,
	error: string | null
): Promise<void> {
	return dbOperation('markGuildPost', async () => {
		await getUserDb()
			.update(discordGuildPosts)
			.set({ lastPostedWeek: weekStart, lastError: error })
			.where(eq(discordGuildPosts.channelId, channelId));
	});
}
