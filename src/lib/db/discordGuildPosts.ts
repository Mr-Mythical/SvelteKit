/**
 * Discord channels that get a WoW guild's Mythic+ leaderboard after each
 * weekly reset: one guild per channel, a few channels per Discord server.
 */
import { and, asc, count, eq, gte, isNull, lt, ne, notExists, or, sql } from 'drizzle-orm';
import { getUserDb } from './userDb';
import { discordGuildPosts, guildMembers, knownCharacters } from './userSchema';
import { dbOperation } from './_helpers';
import { hiddenFilter } from './playerCollection';
import { GUILD_MIN_LEVEL } from './guilds';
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

/**
 * Channels not posted to this week, oldest first. A guild's post waits until
 * every max-level member has been looked up since the reset, which closes
 * last week's numbers, unless `waitUntil` has passed.
 */
export function dueGuildPosts(
	region: string,
	weekStart: Date,
	limit: number,
	opts: { now?: Date; waitUntil?: Date } = {}
): Promise<GuildPost[]> {
	return dbOperation('dueGuildPosts', async () => {
		const db = getUserDb();
		const waited = opts.waitUntil && (opts.now ?? new Date()) >= opts.waitUntil;
		const unchecked = db
			.select({ one: sql`1` })
			.from(guildMembers)
			.innerJoin(
				knownCharacters,
				and(
					eq(knownCharacters.region, guildMembers.region),
					eq(knownCharacters.realm, guildMembers.realm),
					eq(knownCharacters.name, guildMembers.name)
				)
			)
			.where(
				and(
					eq(guildMembers.region, discordGuildPosts.region),
					eq(guildMembers.guildRealm, discordGuildPosts.guildRealm),
					eq(guildMembers.guildSlug, discordGuildPosts.guildSlug),
					gte(guildMembers.level, GUILD_MIN_LEVEL),
					or(isNull(knownCharacters.runsAt), lt(knownCharacters.runsAt, weekStart)),
					hiddenFilter(guildMembers.region, guildMembers.realm, guildMembers.name)
				)
			);
		const rows = await db
			.select()
			.from(discordGuildPosts)
			.where(
				and(
					eq(discordGuildPosts.region, region),
					or(
						isNull(discordGuildPosts.lastPostedWeek),
						lt(discordGuildPosts.lastPostedWeek, weekStart)
					),
					waited ? undefined : notExists(unchecked)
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
