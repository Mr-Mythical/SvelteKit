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
 * Lock key for adding a server's weekly posts, the first half of a two-key
 * advisory lock (the second is the Discord server). Score goals use 1 and
 * saved teams 2.
 */
const GUILD_POST_LOCK = 3;

/**
 * Post `key`'s leaderboard to a channel, replacing the guild the channel had.
 * The first post comes after the next reset: the current week counts as
 * posted. The count and the write share one transaction, which holds a lock
 * for the Discord server, so two channels added at once cannot both take the
 * server's last place. A channel that already has a post can always change
 * its guild: that adds no post.
 */
export function setGuildPost(
	post: { channelId: string; discordGuildId: string; key: GuildKey; createdBy: string },
	weekStart: Date,
	now: Date = new Date()
): Promise<'saved' | 'limit-reached'> {
	return dbOperation('setGuildPost', () =>
		getUserDb().transaction(async (tx) => {
			await tx.execute(
				sql`select pg_advisory_xact_lock(${GUILD_POST_LOCK}::int, hashtext(${post.discordGuildId}))`
			);
			const [existing] = await tx
				.select({ channelId: discordGuildPosts.channelId })
				.from(discordGuildPosts)
				.where(eq(discordGuildPosts.channelId, post.channelId));
			if (!existing) {
				const [others] = await tx
					.select({ n: count() })
					.from(discordGuildPosts)
					.where(
						and(
							eq(discordGuildPosts.discordGuildId, post.discordGuildId),
							ne(discordGuildPosts.channelId, post.channelId)
						)
					);
				if ((others?.n ?? 0) >= MAX_POSTS_PER_SERVER) return 'limit-reached' as const;
			}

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
			await tx
				.insert(discordGuildPosts)
				.values({ channelId: post.channelId, ...values })
				.onConflictDoUpdate({ target: discordGuildPosts.channelId, set: values });
			return 'saved' as const;
		})
	);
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

/**
 * Claim this week's post for a channel before posting it: true only for the
 * call that moved the channel's week forward. Two weekly runs that overlap
 * can both read the same channel as due, and only one of them should post.
 * The claim clears last week's error; `markGuildPost` records this week's.
 */
export function claimGuildPost(channelId: string, weekStart: Date): Promise<boolean> {
	return dbOperation('claimGuildPost', async () => {
		const rows = await getUserDb()
			.update(discordGuildPosts)
			.set({ lastPostedWeek: weekStart, lastError: null })
			.where(
				and(
					eq(discordGuildPosts.channelId, channelId),
					or(
						isNull(discordGuildPosts.lastPostedWeek),
						lt(discordGuildPosts.lastPostedWeek, weekStart)
					)
				)
			)
			.returning({ channelId: discordGuildPosts.channelId });
		return rows.length > 0;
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
