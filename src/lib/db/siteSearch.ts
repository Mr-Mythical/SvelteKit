/**
 * Name lookups for the site search: characters the site has seen (Mythic+
 * leaderboards, guild rosters, profile visits) and guilds someone opened.
 * Hidden characters never show up. Both prefix searches use a
 * text_pattern_ops index, so `name like 'abc%'` stays fast on big tables.
 */
import { and, asc, desc, eq, or, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { getUserDb, type UserDb } from './userDb';
import { guilds, knownCharacters } from './userSchema';
import { dbOperation } from './_helpers';
import { hiddenFilter } from './playerCollection';

export interface RealmRef {
	region: string;
	realm: string;
}

export interface CharacterHit {
	region: string;
	realm: string;
	name: string;
	displayName: string;
	className: string | null;
	score: number | null;
}

export interface GuildHit {
	region: string;
	realm: string;
	slug: string;
	name: string;
	realmName: string;
}

export interface NameSearch {
	/** Lowercase name, or the start of one when `prefix` is true. */
	text: string;
	prefix: boolean;
	region?: string | null;
	/** Only these realms, when given. */
	realms?: RealmRef[];
	limit: number;
}

/**
 * Text for a LIKE pattern, matched literally: `%`, `_` and the escape
 * character itself (backslash, Postgres's default) each get a backslash, so
 * a search for "a_b" does not also match "acb".
 */
export function escapeLike(text: string): string {
	return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function matchText(column: AnyPgColumn, search: NameSearch): SQL {
	return search.prefix
		? sql`${column} like ${`${escapeLike(search.text)}%`}`
		: sql`${column} = ${search.text}`;
}

function inRealms(regionColumn: AnyPgColumn, realmColumn: AnyPgColumn, search: NameSearch): SQL[] {
	const filters: SQL[] = [];
	if (search.region) filters.push(eq(regionColumn, search.region));
	if (search.realms?.length) {
		const realmFilter = or(
			...search.realms.map((r) => and(eq(regionColumn, r.region), eq(realmColumn, r.realm)))
		);
		if (realmFilter) filters.push(realmFilter);
	}
	return filters;
}

/** Known characters by name, highest score first. */
export function searchCharacters(
	search: NameSearch,
	db: UserDb = getUserDb()
): Promise<CharacterHit[]> {
	return dbOperation('searchCharacters', async () => {
		const k = knownCharacters;
		return db
			.select({
				region: k.region,
				realm: k.realm,
				name: k.name,
				displayName: k.displayName,
				className: k.className,
				score: k.score
			})
			.from(k)
			.where(
				and(
					matchText(k.name, search),
					...inRealms(k.region, k.realm, search),
					hiddenFilter(k.region, k.realm, k.name)
				)
			)
			.orderBy(sql`${k.score} desc nulls last`, asc(k.name))
			.limit(search.limit);
	});
}

/** Stored guilds by slug, most recently viewed first. */
export function searchGuilds(search: NameSearch, db: UserDb = getUserDb()): Promise<GuildHit[]> {
	return dbOperation('searchGuilds', async () => {
		return db
			.select({
				region: guilds.region,
				realm: guilds.realm,
				slug: guilds.slug,
				name: guilds.name,
				realmName: guilds.realmName
			})
			.from(guilds)
			.where(and(matchText(guilds.slug, search), ...inRealms(guilds.region, guilds.realm, search)))
			.orderBy(desc(guilds.lastViewedAt))
			.limit(search.limit);
	});
}
