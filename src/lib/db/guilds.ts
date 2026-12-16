/**
 * Guilds, their rosters, and the member lookups that fill in scores and runs.
 * Members are also stored in known_characters, so guild members get character
 * pages, site search results and sitemap entries like collected players. Hidden characters
 * are left out of everything a guild page shows.
 */
import { and, asc, desc, eq, exists, gte, isNull, lt, or, sql } from 'drizzle-orm';
import { alias, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { getUserDb, type UserDb } from './userDb';
import {
	characterScoreWeeks,
	discordGuildPosts,
	guildMembers,
	guilds,
	knownCharacters
} from './userSchema';
import { dbOperation, statementChunks } from './_helpers';
import { hiddenFilter, saveSeenCharacters, type SeenCharacter } from './playerCollection';
import type { CharacterKey } from './characterSnapshots';
import type { BestRun } from '$lib/calculations/goalPlan';
import type { FetchedGuild, GuildKey } from '$lib/server/guildRoster';
import type { GuildMemberData } from '$lib/calculations/guildView';
import { rosterChanges, type RosterEntry } from '$lib/calculations/rosterChanges';

/** Max level this expansion: only these members are ranked and looked up. */
export const GUILD_MIN_LEVEL = 90;

export interface GuildRow {
	region: string;
	realm: string;
	slug: string;
	name: string;
	realmName: string;
	faction: string | null;
	rosterAt: Date;
	firstSeenAt: Date;
	lastViewedAt: Date;
}

const guildMatches = (key: GuildKey) =>
	and(eq(guilds.region, key.region), eq(guilds.realm, key.realm), eq(guilds.slug, key.slug));

const memberOf = (key: GuildKey) =>
	and(
		eq(guildMembers.region, key.region),
		eq(guildMembers.guildRealm, key.realm),
		eq(guildMembers.guildSlug, key.slug)
	);

export function getGuild(key: GuildKey, db: UserDb = getUserDb()): Promise<GuildRow | null> {
	return dbOperation('getGuild', async () => {
		const [row] = await db.select().from(guilds).where(guildMatches(key));
		return row ?? null;
	});
}

/**
 * Store a freshly fetched guild: its summary, what changed on its roster
 * (members who joined or left, and those whose name, class, level or rank is
 * different), and max-level members as known characters. A member stored as
 * fetched is not written again: most of a roster is the same every day, and
 * replacing all of it on each fetch was the largest write on the database.
 */
export function saveGuildRoster(
	key: GuildKey,
	fetched: FetchedGuild,
	now: Date = new Date(),
	db: UserDb = getUserDb()
): Promise<void> {
	return dbOperation('saveGuildRoster', async () => {
		const roster: RosterEntry[] = fetched.members.map((m) => ({
			realm: m.realmSlug,
			name: m.name.toLowerCase(),
			displayName: m.name,
			className: m.className,
			level: m.level,
			rank: m.rank
		}));

		await db.transaction(async (tx) => {
			const info = {
				name: fetched.info.name,
				realmName: fetched.info.realmName || key.realm,
				faction: fetched.info.faction,
				rosterAt: now
			};
			await tx
				.insert(guilds)
				.values({ ...key, ...info, firstSeenAt: now, lastViewedAt: now })
				.onConflictDoUpdate({ target: [guilds.region, guilds.realm, guilds.slug], set: info });

			const stored = await tx
				.select({
					realm: guildMembers.realm,
					name: guildMembers.name,
					displayName: guildMembers.displayName,
					className: guildMembers.className,
					level: guildMembers.level,
					rank: guildMembers.rank
				})
				.from(guildMembers)
				.where(memberOf(key));
			const { changed, left } = rosterChanges(stored, roster);

			for (const chunk of statementChunks(left)) {
				await tx
					.delete(guildMembers)
					.where(
						and(
							memberOf(key),
							or(
								...chunk.map((m) =>
									and(eq(guildMembers.realm, m.realm), eq(guildMembers.name, m.name))
								)
							)
						)
					);
			}
			const rows = changed.map((m) => ({
				region: key.region,
				guildRealm: key.realm,
				guildSlug: key.slug,
				...m
			}));
			for (const chunk of statementChunks(rows)) {
				await tx
					.insert(guildMembers)
					.values(chunk)
					.onConflictDoUpdate({
						target: [
							guildMembers.region,
							guildMembers.guildRealm,
							guildMembers.guildSlug,
							guildMembers.realm,
							guildMembers.name
						],
						set: {
							displayName: sql`excluded.display_name`,
							className: sql`excluded.class_name`,
							level: sql`excluded.level`,
							rank: sql`excluded.rank`
						}
					});
			}

			// Each member once: the one listed last, as in the roster stored above.
			const maxLevel = new Map<string, SeenCharacter>();
			for (const m of roster) {
				if (m.level < GUILD_MIN_LEVEL) maxLevel.delete(`${m.realm}/${m.name}`);
				else {
					maxLevel.set(`${m.realm}/${m.name}`, {
						realm: m.realm,
						name: m.name,
						displayName: m.displayName,
						className: m.className,
						specName: null,
						level: m.level
					});
				}
			}
			await saveSeenCharacters(key.region, [...maxLevel.values()], now, tx);
		});
	});
}

export function touchGuild(key: GuildKey, now: Date, db: UserDb = getUserDb()): Promise<void> {
	return dbOperation('touchGuild', async () => {
		await db.update(guilds).set({ lastViewedAt: now }).where(guildMatches(key));
	});
}

export interface ClaimedMember extends CharacterKey {
	displayName: string;
	/** The runs stored before this lookup, for the weekly rows. */
	runs: BestRun[] | null;
	runsAt: Date | null;
}

/** Which members a lookup is due for. */
export interface LookupDue {
	/** No lookup has succeeded since then. */
	staleBefore: Date;
	/** And none was tried since then (a failed one waits). */
	retryBefore: Date;
}

function staleOrUnchecked(column: AnyPgColumn, before: Date) {
	return or(isNull(column), lt(column, before));
}

export function lookupIsDue(
	kc: { runsAt: AnyPgColumn; runsCheckedAt: AnyPgColumn },
	due: LookupDue
) {
	return and(
		staleOrUnchecked(kc.runsAt, due.staleBefore),
		staleOrUnchecked(kc.runsCheckedAt, due.retryBefore)
	);
}

/**
 * Pick up to `limit` max-level members due for a lookup, longest unchecked
 * first, and mark them tried now, so a second viewer (or the scheduled job)
 * doesn't look up the same members at the same time.
 */
export function claimStaleMembers(
	key: GuildKey,
	due: LookupDue,
	limit: number,
	now: Date,
	db: UserDb = getUserDb()
): Promise<ClaimedMember[]> {
	return dbOperation('claimStaleMembers', async () => {
		const kc = alias(knownCharacters, 'kc_pick');
		const picked = db
			.select({ region: kc.region, realm: kc.realm, name: kc.name })
			.from(guildMembers)
			.innerJoin(
				kc,
				and(
					eq(kc.region, guildMembers.region),
					eq(kc.realm, guildMembers.realm),
					eq(kc.name, guildMembers.name)
				)
			)
			.where(
				and(
					memberOf(key),
					gte(guildMembers.level, GUILD_MIN_LEVEL),
					lookupIsDue(kc, due),
					hiddenFilter(kc.region, kc.realm, kc.name)
				)
			)
			.orderBy(sql`${kc.runsAt} asc nulls first`, asc(guildMembers.rank), asc(kc.name))
			.limit(limit)
			.for('update', { of: kc, skipLocked: true });

		const claimed = await db
			.update(knownCharacters)
			.set({ runsCheckedAt: now })
			.where(
				sql`(${knownCharacters.region}, ${knownCharacters.realm}, ${knownCharacters.name}) in ${picked}`
			)
			.returning({
				region: knownCharacters.region,
				realm: knownCharacters.realm,
				name: knownCharacters.name,
				displayName: knownCharacters.displayName,
				runs: knownCharacters.runs,
				runsAt: knownCharacters.runsAt
			});
		return claimed.map((m) => ({ ...m, runs: (m.runs as BestRun[] | null) ?? null }));
	});
}

/**
 * Max-level members still due for a lookup: the ones claimStaleMembers would
 * pick (same join and filters).
 */
export function countStaleMembers(
	key: GuildKey,
	due: LookupDue,
	db: UserDb = getUserDb()
): Promise<number> {
	return dbOperation('countStaleMembers', async () => {
		const [row] = await db
			.select({ n: sql<number>`count(*)::int` })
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
					memberOf(key),
					gte(guildMembers.level, GUILD_MIN_LEVEL),
					lookupIsDue(knownCharacters, due),
					hiddenFilter(guildMembers.region, guildMembers.realm, guildMembers.name)
				)
			);
		return Number(row?.n ?? 0);
	});
}

/** A member with known score, runs and the score row of the requested week. */
export type GuildMemberRow = GuildMemberData;

/**
 * Every visible member. Max-level members come with their known score, runs
 * and the score row for `weekStart`; members below max level are never ranked
 * or looked up, so they are read from the roster alone (spec, score, runs and
 * week are null). More than half of a typical roster is below max level, and
 * looking each of them up in three more tables was most of this read.
 */
export function getGuildMemberRows(
	key: GuildKey,
	weekStart: Date,
	db: UserDb = getUserDb()
): Promise<GuildMemberRow[]> {
	return dbOperation('getGuildMemberRows', async () => {
		const visible = hiddenFilter(guildMembers.region, guildMembers.realm, guildMembers.name);
		const ranked = await db
			.select({
				realm: guildMembers.realm,
				name: guildMembers.name,
				displayName: guildMembers.displayName,
				className: guildMembers.className,
				level: guildMembers.level,
				rank: guildMembers.rank,
				specName: knownCharacters.specName,
				score: knownCharacters.score,
				runs: knownCharacters.runs,
				lookedUpAt: knownCharacters.runsAt,
				attemptedAt: knownCharacters.runsCheckedAt,
				baselineScore: characterScoreWeeks.baselineScore,
				baselineAt: characterScoreWeeks.baselineAt,
				endScore: characterScoreWeeks.endScore
			})
			.from(guildMembers)
			.leftJoin(
				knownCharacters,
				and(
					eq(knownCharacters.region, guildMembers.region),
					eq(knownCharacters.realm, guildMembers.realm),
					eq(knownCharacters.name, guildMembers.name)
				)
			)
			.leftJoin(
				characterScoreWeeks,
				and(
					eq(characterScoreWeeks.region, guildMembers.region),
					eq(characterScoreWeeks.realm, guildMembers.realm),
					eq(characterScoreWeeks.name, guildMembers.name),
					eq(characterScoreWeeks.weekStart, weekStart)
				)
			)
			.where(and(memberOf(key), gte(guildMembers.level, GUILD_MIN_LEVEL), visible));
		const others = await db
			.select({
				realm: guildMembers.realm,
				name: guildMembers.name,
				displayName: guildMembers.displayName,
				className: guildMembers.className,
				level: guildMembers.level,
				rank: guildMembers.rank
			})
			.from(guildMembers)
			.where(and(memberOf(key), lt(guildMembers.level, GUILD_MIN_LEVEL), visible));

		const rows: GuildMemberRow[] = ranked.map((r) => ({
			realm: r.realm,
			name: r.name,
			displayName: r.displayName,
			className: r.className,
			specName: r.specName,
			level: r.level,
			rank: r.rank,
			score: r.score,
			runs: (r.runs as BestRun[] | null) ?? null,
			lookedUpAt: r.lookedUpAt,
			attemptedAt: r.attemptedAt,
			week:
				r.baselineScore !== null && r.endScore !== null && r.baselineAt !== null
					? { baselineScore: r.baselineScore, baselineAt: r.baselineAt, endScore: r.endScore }
					: null
		}));
		for (const member of others) {
			rows.push({
				...member,
				specName: null,
				score: null,
				runs: null,
				lookedUpAt: null,
				attemptedAt: null,
				week: null
			});
		}
		return rows;
	});
}

export interface GuildsDue {
	/** Guilds opened since then are tracked (as are guilds posted to Discord). */
	viewedAfter: Date;
	/** Rosters fetched before then are due. */
	rosterBefore: Date;
	/** Which members are due for a lookup. */
	members: LookupDue;
	limit: number;
}

/**
 * Tracked guilds with work due for the background refresh: an old roster, or
 * members to look up. Tracked means opened recently or posted to a Discord
 * channel each week. Oldest roster first.
 */
export function guildsDue(
	region: string,
	due: GuildsDue,
	db: UserDb = getUserDb()
): Promise<GuildRow[]> {
	return dbOperation('guildsDue', async () => {
		const subscribed = db
			.select({ one: sql`1` })
			.from(discordGuildPosts)
			.where(
				and(
					eq(discordGuildPosts.region, guilds.region),
					eq(discordGuildPosts.guildRealm, guilds.realm),
					eq(discordGuildPosts.guildSlug, guilds.slug)
				)
			);
		const staleMember = db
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
					eq(guildMembers.region, guilds.region),
					eq(guildMembers.guildRealm, guilds.realm),
					eq(guildMembers.guildSlug, guilds.slug),
					gte(guildMembers.level, GUILD_MIN_LEVEL),
					lookupIsDue(knownCharacters, due.members),
					hiddenFilter(guildMembers.region, guildMembers.realm, guildMembers.name)
				)
			);
		return db
			.select()
			.from(guilds)
			.where(
				and(
					eq(guilds.region, region),
					or(gte(guilds.lastViewedAt, due.viewedAfter), exists(subscribed)),
					or(lt(guilds.rosterAt, due.rosterBefore), exists(staleMember))
				)
			)
			.orderBy(asc(guilds.rosterAt))
			.limit(due.limit);
	});
}

/**
 * Put off the next roster fetch after a failed one: the roster counts as
 * fetched at `rosterAt` (never moved back).
 */
export function delayRosterFetch(
	key: GuildKey,
	rosterAt: Date,
	db: UserDb = getUserDb()
): Promise<void> {
	return dbOperation('delayRosterFetch', async () => {
		await db
			.update(guilds)
			.set({ rosterAt })
			.where(and(guildMatches(key), lt(guilds.rosterAt, rosterAt)));
	});
}

export interface SitemapGuild {
	region: string;
	realm: string;
	slug: string;
	rosterAt: Date;
}

/** How many guilds the sitemap lists at most. */
export const SITEMAP_GUILDS_MAX = 5_000;

/**
 * Most recently viewed first; the rest of the key settles ties, so one read
 * has a stable order. A guild viewed between two reads moves to the top, so
 * pages read one after another can repeat or skip a guild: the list favours
 * recently viewed guilds over a fixed order.
 */
const sitemapGuildOrder = [
	desc(guilds.lastViewedAt),
	asc(guilds.region),
	asc(guilds.realm),
	asc(guilds.slug)
];

/**
 * Guilds in one page of a paged guild sitemap. Building a URL costs CPU, and a
 * Cloudflare request has 10 ms of it, so a cache miss builds at most this many
 * rather than all `SITEMAP_GUILDS_MAX` at once.
 */
export const SITEMAP_GUILDS_PER_PAGE = 2_000;

/** Stored guilds for the sitemap, most recently viewed first. */
export function sitemapGuilds(limit: number, db: UserDb = getUserDb()): Promise<SitemapGuild[]> {
	return sitemapGuildPage(0, limit, limit, db);
}

/**
 * `limit` guilds of the sitemap after the first `offset`, never past `cap`,
 * in the same order as `sitemapGuilds`. With `countSitemapGuilds` this serves
 * a sitemap index and its pages. Pages built at different times can repeat
 * or skip a guild, as /guild/all's can (see `sitemapGuildOrder`).
 */
export function sitemapGuildPage(
	offset: number,
	limit: number,
	cap: number = SITEMAP_GUILDS_MAX,
	db: UserDb = getUserDb()
): Promise<SitemapGuild[]> {
	return dbOperation('sitemapGuilds', async () => {
		if (limit <= 0 || offset < 0 || offset >= cap) return [];
		return db
			.select({
				region: guilds.region,
				realm: guilds.realm,
				slug: guilds.slug,
				rosterAt: guilds.rosterAt
			})
			.from(guilds)
			.orderBy(...sitemapGuildOrder)
			.offset(offset)
			.limit(Math.min(limit, cap - offset));
	});
}

export interface DirectoryGuild {
	region: string;
	realm: string;
	slug: string;
	name: string;
	realmName: string;
}

/**
 * The same guilds as `sitemapGuilds`, a page at a time, with what a list shows
 * of each: the pages of /guild/all, which give every guild in the sitemap a
 * link from inside the site.
 */
export function directoryGuilds(
	offset: number,
	limit: number,
	cap: number = SITEMAP_GUILDS_MAX,
	db: UserDb = getUserDb()
): Promise<DirectoryGuild[]> {
	return dbOperation('directoryGuilds', async () => {
		if (limit <= 0 || offset >= cap) return [];
		return db
			.select({
				region: guilds.region,
				realm: guilds.realm,
				slug: guilds.slug,
				name: guilds.name,
				realmName: guilds.realmName
			})
			.from(guilds)
			.orderBy(...sitemapGuildOrder)
			.offset(offset)
			.limit(Math.min(limit, cap - offset));
	});
}

/** How many guilds the sitemap lists: at most `cap`. */
export function countSitemapGuilds(
	cap: number = SITEMAP_GUILDS_MAX,
	db: UserDb = getUserDb()
): Promise<number> {
	return dbOperation('countSitemapGuilds', async () => {
		// Counted up to the cap and no further.
		const capped = db.select({ region: guilds.region }).from(guilds).limit(cap).as('capped');
		const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(capped);
		return Number(row?.n ?? 0);
	});
}
