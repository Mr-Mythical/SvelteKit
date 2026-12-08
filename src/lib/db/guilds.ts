/**
 * Guilds, their rosters, and the member lookups that fill in scores and runs.
 * Members are also stored in known_characters, so guild members get character
 * pages, ranks and sitemap entries like collected players. Hidden characters
 * are left out of everything a guild page shows.
 */
import { and, asc, desc, eq, exists, gte, isNull, lt, or, sql } from 'drizzle-orm';
import { alias, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { getUserDb } from './userDb';
import {
	characterScoreWeeks,
	discordGuildPosts,
	guildMembers,
	guilds,
	knownCharacters
} from './userSchema';
import { dbOperation, statementChunks } from './_helpers';
import { hiddenFilter } from './playerCollection';
import type { CharacterKey, UserDb } from './characterSnapshots';
import type { BestRun } from '$lib/calculations/goalPlan';
import type { FetchedGuild, GuildKey } from '$lib/server/guildRoster';
import type { GuildMemberData } from '$lib/calculations/guildView';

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
 * Store a freshly fetched guild: its summary, the whole roster (replacing the
 * old one), and max-level members as known characters.
 */
export function saveGuildRoster(
	key: GuildKey,
	fetched: FetchedGuild,
	now: Date = new Date(),
	db: UserDb = getUserDb()
): Promise<void> {
	return dbOperation('saveGuildRoster', async () => {
		const unique = new Map(
			fetched.members.map((m) => [`${m.realmSlug}/${m.name.toLowerCase()}`, m] as const)
		);
		const members = [...unique.values()];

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

			await tx.delete(guildMembers).where(memberOf(key));
			const rows = members.map((m) => ({
				region: key.region,
				guildRealm: key.realm,
				guildSlug: key.slug,
				realm: m.realmSlug,
				name: m.name.toLowerCase(),
				displayName: m.name,
				className: m.className,
				level: m.level,
				rank: m.rank
			}));
			for (const chunk of statementChunks(rows)) {
				await tx.insert(guildMembers).values(chunk);
			}

			const known = members
				.filter((m) => m.level >= GUILD_MIN_LEVEL)
				.map((m) => ({
					region: key.region,
					realm: m.realmSlug,
					name: m.name.toLowerCase(),
					displayName: m.name,
					className: m.className,
					level: m.level,
					lastSeenAt: now
				}));
			for (const chunk of statementChunks(known)) {
				await tx
					.insert(knownCharacters)
					.values(chunk)
					.onConflictDoUpdate({
						target: [knownCharacters.region, knownCharacters.realm, knownCharacters.name],
						set: {
							displayName: sql`excluded.display_name`,
							className: sql`coalesce(excluded.class_name, ${knownCharacters.className})`,
							level: sql`excluded.level`,
							lastSeenAt: sql`excluded.last_seen_at`
						}
					});
			}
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

/** Every visible member with known score, runs and the score row for `weekStart`. */
export function getGuildMemberRows(
	key: GuildKey,
	weekStart: Date,
	db: UserDb = getUserDb()
): Promise<GuildMemberRow[]> {
	return dbOperation('getGuildMemberRows', async () => {
		const rows = await db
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
			.where(
				and(memberOf(key), hiddenFilter(guildMembers.region, guildMembers.realm, guildMembers.name))
			);
		return rows.map((r) => ({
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

/** Stored guilds for the sitemap, most recently viewed first. */
export function sitemapGuilds(limit: number, db: UserDb = getUserDb()): Promise<SitemapGuild[]> {
	return dbOperation('sitemapGuilds', async () => {
		return db
			.select({
				region: guilds.region,
				realm: guilds.realm,
				slug: guilds.slug,
				rosterAt: guilds.rosterAt
			})
			.from(guilds)
			.orderBy(desc(guilds.lastViewedAt))
			.limit(limit);
	});
}
