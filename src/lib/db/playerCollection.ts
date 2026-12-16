/**
 * Characters found on Blizzard's Mythic+ leaderboards and on profile visits:
 * crawl state, runs with their members, scores, "played with" and the
 * character sitemap. Hidden characters (character_hidden) never show up in
 * "played with" lists or the sitemap.
 */
import { and, asc, eq, gt, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { getUserDb, type UserDb, type UserDbOrTx } from './userDb';
import {
	collectorState,
	knownCharacters,
	leaderboardRunMembers,
	leaderboardRuns,
	sitemapList
} from './userSchema';
import { dbOperation, rowsOf, statementChunks } from './_helpers';
import type { CharacterKey } from './characterSnapshots';
import type { LeaderboardRun } from '$lib/server/leaderboards';
import { specById } from '$lib/data/specIds';

/** The dungeons a realm has leaderboards for, as last read from Blizzard. */
export interface CollectorDungeons {
	realmId: number;
	ids: number[];
}

export interface CollectorState {
	period: number;
	realmIds: number[];
	/** Index into `realmIds` of the realm being crawled. */
	cursor: number;
	/** Leaderboards of the realm at `cursor` already read (one per dungeon). */
	board: number;
	/**
	 * The dungeon list of the realm being crawled, kept so a call that reads
	 * only a board or two does not spend a Blizzard request reading it again.
	 * Null when not read yet, or in rows written before it was kept.
	 */
	dungeons?: CollectorDungeons | null;
	updatedAt: Date;
}

/**
 * `realm_ids` holds `{ ids, board, dungeons }`. Rows written before boards
 * were tracked hold the bare array of realm ids, which is a crawl at board 0.
 */
export function readRealmIds(value: unknown): { ids: number[]; board: number } {
	if (Array.isArray(value)) return { ids: value as number[], board: 0 };
	const stored = value as { ids?: unknown; board?: unknown } | null;
	return {
		ids: Array.isArray(stored?.ids) ? (stored.ids as number[]) : [],
		board: Number.isSafeInteger(stored?.board) ? (stored!.board as number) : 0
	};
}

/**
 * The dungeon list kept in `realm_ids`, or null when there is none it can
 * trust: rows written before it was kept, or a value of the wrong shape. A
 * null list is read again from Blizzard, so guessing is never needed.
 */
export function readCollectorDungeons(value: unknown): CollectorDungeons | null {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
	const dungeons = (value as { dungeons?: unknown }).dungeons as
		| { realmId?: unknown; ids?: unknown }
		| null
		| undefined;
	if (!dungeons || typeof dungeons !== 'object') return null;
	const { realmId, ids } = dungeons;
	if (!Number.isSafeInteger(realmId)) return null;
	if (!Array.isArray(ids) || !ids.every((id) => Number.isSafeInteger(id))) return null;
	return { realmId: realmId as number, ids: ids as number[] };
}

export function getCollectorState(region: string): Promise<CollectorState | null> {
	return dbOperation('getCollectorState', async () => {
		const [row] = await getUserDb()
			.select()
			.from(collectorState)
			.where(eq(collectorState.region, region));
		if (!row) return null;
		const { ids, board } = readRealmIds(row.realmIds);
		return {
			period: row.period,
			realmIds: ids,
			cursor: row.cursor,
			board,
			dungeons: readCollectorDungeons(row.realmIds),
			updatedAt: row.updatedAt
		};
	});
}

export function saveCollectorState(region: string, state: CollectorState): Promise<void> {
	return dbOperation('saveCollectorState', async () => {
		const set = {
			period: state.period,
			realmIds: { ids: state.realmIds, board: state.board, dungeons: state.dungeons ?? null },
			cursor: state.cursor,
			updatedAt: state.updatedAt
		};
		await getUserDb()
			.insert(collectorState)
			.values({ ...set, region })
			.onConflictDoUpdate({ target: collectorState.region, set });
	});
}

export const hiddenFilter = (region: unknown, realm: unknown, name: unknown) =>
	sql`not exists (select 1 from character_hidden h where h.region = ${region} and h.realm = ${realm} and h.name = ${name})`;

/** A character as a guild roster or a leaderboard lists it. */
export interface SeenCharacter {
	realm: string;
	/** Lowercase. */
	name: string;
	/** With Battle.net's capitalisation. */
	displayName: string;
	/** Null when the source doesn't say: the stored value stays. */
	className: string | null;
	specName: string | null;
	level: number | null;
}

/** A stored character's `last_seen_at` is written again once it is this old. */
export const SEEN_AGAIN_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Add characters a roster or a leaderboard lists to known_characters, and
 * update the stored ones whose name, class, spec or level changed. Every
 * other character is left as it is: `last_seen_at` moves only once it is
 * SEEN_AGAIN_MS old. Rosters and leaderboards list the same characters day
 * after day, and writing every row again each time (with its entry in each
 * index) was most of what the database wrote.
 *
 * `characters` holds each character once.
 */
export function saveSeenCharacters(
	region: string,
	characters: SeenCharacter[],
	now: Date,
	db: UserDbOrTx = getUserDb()
): Promise<void> {
	return dbOperation('saveSeenCharacters', async () => {
		// Times are stored without a zone, in UTC; the cast drops the Z.
		const seenAt = sql`${now.toISOString()}::timestamp`;
		const seenBefore = sql`${new Date(now.getTime() - SEEN_AGAIN_MS).toISOString()}::timestamp`;
		for (const chunk of statementChunks(characters)) {
			const values = chunk.map(
				(c) =>
					sql`(${c.realm}, ${c.name}, ${c.displayName}, ${c.className}, ${c.specName}, ${c.level}::int)`
			);
			await db.execute(sql`
				insert into known_characters as kc
					(region, realm, name, display_name, class_name, spec_name, level, last_seen_at)
				select ${region}, seen.realm, seen.name, seen.display_name, seen.class_name,
					seen.spec_name, seen.level, ${seenAt}
				from (values ${sql.join(values, sql`, `)})
					as seen (realm, name, display_name, class_name, spec_name, level)
				left join known_characters old
					on old.region = ${region} and old.realm = seen.realm and old.name = seen.name
				where old.name is null
					or old.display_name <> seen.display_name
					or old.class_name is distinct from coalesce(seen.class_name, old.class_name)
					or old.spec_name is distinct from coalesce(seen.spec_name, old.spec_name)
					or old.level is distinct from coalesce(seen.level, old.level)
					or old.last_seen_at < ${seenBefore}
				on conflict (region, realm, name) do update set
					display_name = excluded.display_name,
					class_name = coalesce(excluded.class_name, kc.class_name),
					spec_name = coalesce(excluded.spec_name, kc.spec_name),
					level = coalesce(excluded.level, kc.level),
					last_seen_at = excluded.last_seen_at
			`);
		}
	});
}

/**
 * Store the runs of a leaderboard that are not stored yet (each once, however
 * many realm leaderboards list it), with their members, and add or update
 * those members in known_characters. A leaderboard is read again every few
 * hours and most of it is stored by then: those runs and their members are
 * only looked up, not written again. Returns how many characters the runs list.
 */
export function saveLeaderboardRuns(
	region: string,
	period: number,
	runs: LeaderboardRun[],
	now: Date = new Date()
): Promise<number> {
	return dbOperation('saveLeaderboardRuns', async () => {
		const db = getUserDb();
		const runKey = (dungeonId: number, completedAt: Date, durationMs: number) =>
			`${dungeonId}/${completedAt.getTime()}/${durationMs}`;

		// One entry per run, and per member of it.
		type Member = SeenCharacter & { specId: number | null };
		const wanted = new Map<string, { run: LeaderboardRun; members: Map<string, Member> }>();
		const everyone = new Set<string>();
		for (const run of runs) {
			const members = new Map<string, Member>();
			for (const m of run.members) {
				const realm = m.realmSlug.toLowerCase();
				const name = m.name.toLowerCase();
				const spec = specById(m.specId);
				members.set(`${realm}/${name}`, {
					realm,
					name,
					displayName: m.name,
					className: spec?.className ?? null,
					specName: spec?.specName ?? null,
					level: null,
					specId: m.specId
				});
				everyone.add(`${realm}/${name}`);
			}
			wanted.set(runKey(run.dungeonId, run.completedAt, run.durationMs), { run, members });
		}
		const entries = [...wanted.entries()];

		// What is stored: each run's id, and how many members are stored with it.
		const stored = new Map<string, { id: number; members: number }>();
		const lookups = entries.map(([, { run }], n) => ({
			n,
			dungeonId: run.dungeonId,
			completedAt: run.completedAt.toISOString(),
			durationMs: run.durationMs
		}));
		for (const chunk of statementChunks(lookups)) {
			const values = chunk.map(
				(r) =>
					sql`(${r.n}::int, ${r.dungeonId}::int, ${r.completedAt}::timestamp, ${r.durationMs}::int)`
			);
			const found = rowsOf<{ n: number; id: number; members: number }>(
				await db.execute(sql`
					select wanted.n, r.id,
						(select count(*)::int from leaderboard_run_members m where m.run_id = r.id) as members
					from (values ${sql.join(values, sql`, `)})
						as wanted (n, dungeon_id, completed_at, duration_ms)
					join leaderboard_runs r on r.region = ${region}
						and r.dungeon_id = wanted.dungeon_id
						and r.completed_at = wanted.completed_at
						and r.duration_ms = wanted.duration_ms
				`)
			);
			for (const row of found) {
				stored.set(entries[Number(row.n)][0], { id: Number(row.id), members: Number(row.members) });
			}
		}

		// New runs, and stored runs that miss members (a call that stopped half way).
		const fresh = entries.filter(([key]) => !stored.has(key));
		const incomplete = entries.filter(([key, { members }]) => {
			const run = stored.get(key);
			return run !== undefined && run.members < members.size;
		});
		const toStore = [...fresh, ...incomplete];
		if (toStore.length === 0) return everyone.size;

		// Characters before members, so a stored member always has its character row.
		const seen = new Map<string, SeenCharacter>();
		for (const [, { members }] of toStore) {
			for (const [id, { specId: _specId, ...character }] of members) seen.set(id, character);
		}
		await saveSeenCharacters(region, [...seen.values()], now, db);

		const ids = new Map<string, number>();
		for (const [key] of incomplete) ids.set(key, stored.get(key)!.id);
		const runRows = fresh.map(([, { run }]) => ({
			region,
			period,
			dungeonId: run.dungeonId,
			keystoneLevel: run.keystoneLevel,
			durationMs: run.durationMs,
			completedAt: run.completedAt
		}));
		for (const chunk of statementChunks(runRows)) {
			// Another call may have stored a run in the meantime: its id is still needed.
			const added = await db
				.insert(leaderboardRuns)
				.values(chunk)
				.onConflictDoUpdate({
					target: [
						leaderboardRuns.region,
						leaderboardRuns.dungeonId,
						leaderboardRuns.completedAt,
						leaderboardRuns.durationMs
					],
					set: { period }
				})
				.returning({
					id: leaderboardRuns.id,
					dungeonId: leaderboardRuns.dungeonId,
					completedAt: leaderboardRuns.completedAt,
					durationMs: leaderboardRuns.durationMs
				});
			for (const row of added)
				ids.set(runKey(row.dungeonId, row.completedAt, row.durationMs), row.id);
		}

		const memberRows: (typeof leaderboardRunMembers.$inferInsert)[] = [];
		for (const [key, { members }] of toStore) {
			const runId = ids.get(key);
			if (runId === undefined) continue;
			for (const m of members.values()) {
				memberRows.push({ runId, region, realm: m.realm, name: m.name, specId: m.specId });
			}
		}
		for (const chunk of statementChunks(memberRows)) {
			await db.insert(leaderboardRunMembers).values(chunk).onConflictDoNothing();
		}
		return everyone.size;
	});
}

/** Runs older than `before` go, with their members. */
export function pruneLeaderboardRuns(before: Date): Promise<void> {
	return dbOperation('pruneLeaderboardRuns', async () => {
		await getUserDb().delete(leaderboardRuns).where(lt(leaderboardRuns.completedAt, before));
	});
}

/**
 * Characters whose score is missing or older than `staleBefore`: the ones
 * never looked up first, then the oldest scores.
 *
 * Two reads that each follow the (region, score_at) index and stop at the
 * limit. One query ordered "missing first, then oldest, then by name" could
 * not use that index for its order, so every call collected and sorted all
 * of a region's due characters to return a few dozen.
 */
export function charactersDueScore(
	region: string,
	staleBefore: Date,
	limit: number
): Promise<CharacterKey[]> {
	return dbOperation('charactersDueScore', async () => {
		const db = getUserDb();
		const key = {
			region: knownCharacters.region,
			realm: knownCharacters.realm,
			name: knownCharacters.name
		};
		// Both reads are ordered by the indexed column, so neither is planned as a scan of the table.
		const unscored = await db
			.select(key)
			.from(knownCharacters)
			.where(and(eq(knownCharacters.region, region), isNull(knownCharacters.scoreAt)))
			.orderBy(asc(knownCharacters.scoreAt))
			.limit(limit);
		if (unscored.length >= limit) return unscored;
		const stale = await db
			.select(key)
			.from(knownCharacters)
			.where(and(eq(knownCharacters.region, region), lt(knownCharacters.scoreAt, staleBefore)))
			.orderBy(asc(knownCharacters.scoreAt))
			.limit(limit - unscored.length);
		return [...unscored, ...stale];
	});
}

/**
 * Put a character's next score lookup off, for a lookup Battle.net did not
 * answer, keeping the score it has: the character counts as looked up at
 * `treatAsCheckedAt`, so `charactersDueScore` returns it again once that time
 * is older than its `staleBefore`. Without it the same few characters would
 * stay at the front of the queue and hold up the rest.
 *
 * `score_at` is also the sitemap's last-modified date, so a deferral moves
 * that date although nothing changed. Keeping the two apart needs a column of
 * its own for the deferral.
 */
export function deferKnownScore(key: CharacterKey, treatAsCheckedAt: Date): Promise<void> {
	return dbOperation('deferKnownScore', async () => {
		await getUserDb()
			.update(knownCharacters)
			.set({ scoreAt: treatAsCheckedAt })
			.where(
				and(
					eq(knownCharacters.region, key.region),
					eq(knownCharacters.realm, key.realm),
					eq(knownCharacters.name, key.name)
				)
			);
	});
}

/** Store a looked-up score; null when the character has no Mythic+ profile. */
export function setKnownScore(key: CharacterKey, score: number | null, now: Date): Promise<void> {
	return dbOperation('setKnownScore', async () => {
		await getUserDb()
			.update(knownCharacters)
			.set({ score, scoreAt: now })
			.where(
				and(
					eq(knownCharacters.region, key.region),
					eq(knownCharacters.realm, key.realm),
					eq(knownCharacters.name, key.name)
				)
			);
	});
}

export interface KnownScore {
	score: number | null;
	className: string | null;
}

/**
 * Latest stored scores for these characters, keyed `region:realm:name`
 * (lowercase). Any number of keys: a long list is read in statements of
 * a safe size, side by side.
 */
export function knownScores(
	keys: CharacterKey[],
	db: UserDb = getUserDb()
): Promise<Map<string, KnownScore>> {
	return dbOperation('knownScores', async () => {
		const found = new Map<string, KnownScore>();
		if (keys.length === 0) return found;
		const k = knownCharacters;
		const chunks = statementChunks(
			keys.map((key) => ({ region: key.region, realm: key.realm, name: key.name }))
		);
		const read = await Promise.all(
			chunks.map((chunk) =>
				db
					.select({
						region: k.region,
						realm: k.realm,
						name: k.name,
						score: k.score,
						className: k.className
					})
					.from(k)
					.where(
						or(
							...chunk.map((key) =>
								and(eq(k.region, key.region), eq(k.realm, key.realm), eq(k.name, key.name))
							)
						)
					)
			)
		);
		for (const row of read.flat()) {
			found.set(`${row.region}:${row.realm}:${row.name}`, {
				score: row.score,
				className: row.className
			});
		}
		return found;
	});
}

export interface PlayedWith {
	realm: string;
	name: string;
	displayName: string;
	className: string | null;
	runs: number;
}

/**
 * Characters who shared the most leaderboard runs with this one.
 *
 * Shared runs are counted first, and names and classes are read for the few
 * results only: joined before the count, every member of every shared run
 * was looked up in known_characters.
 */
export function playedWith(key: CharacterKey, limit = 6): Promise<PlayedWith[]> {
	return dbOperation('playedWith', async () => {
		const result = await getUserDb().execute(sql`
			select mates.realm, mates.name,
				coalesce(kc.display_name, mates.name) as display_name,
				kc.class_name,
				mates.runs
			from (
				select m2.region, m2.realm, m2.name, count(*)::int as runs
				from ${leaderboardRunMembers} m1
				join ${leaderboardRunMembers} m2
					on m2.run_id = m1.run_id and not (m2.realm = m1.realm and m2.name = m1.name)
				where m1.region = ${key.region} and m1.realm = ${key.realm} and m1.name = ${key.name}
					and ${hiddenFilter(sql`m2.region`, sql`m2.realm`, sql`m2.name`)}
				group by m2.region, m2.realm, m2.name
				order by runs desc, m2.name asc, m2.realm asc
				limit ${limit}
			) mates
			left join ${knownCharacters} kc
				on kc.region = mates.region and kc.realm = mates.realm and kc.name = mates.name
			order by mates.runs desc, mates.name asc, mates.realm asc
		`);
		const rows = rowsOf<{
			realm: string;
			name: string;
			display_name: string;
			class_name: string | null;
			runs: number;
		}>(result);
		return rows.map((r) => ({
			realm: r.realm,
			name: r.name,
			displayName: r.display_name,
			className: r.class_name,
			runs: Number(r.runs)
		}));
	});
}

export interface SitemapCharacter {
	region: string;
	realm: string;
	name: string;
	scoreAt: Date | null;
}

/** The sitemap's stored list is built again once it is this old. */
export const SITEMAP_LIST_MS = 24 * 60 * 60 * 1000;
/** The key of the lock that lets one build of the list run at a time; any number. */
const SITEMAP_LIST_LOCK = 7_418_205;

const sitemapWhere = () =>
	and(
		sql`${knownCharacters.score} > 0`,
		hiddenFilter(knownCharacters.region, knownCharacters.realm, knownCharacters.name)
	);

/**
 * Position of the marker row: it says when the list was built and for how
 * many characters, so a list with no characters (a new database, the start of
 * a season) is not built again on every request. Its key is empty, which no
 * character has. Every read of the list itself starts at position 1.
 */
const SITEMAP_MARKER = 0;

/** Whether the stored list was built for `cap` characters and less than SITEMAP_LIST_MS ago. */
async function sitemapListIsCurrent(cap: number, now: Date, db: UserDbOrTx): Promise<boolean> {
	const [marker] = await db
		.select({ builtAt: sitemapList.builtAt, cap: sitemapList.cap })
		.from(sitemapList)
		.where(eq(sitemapList.position, SITEMAP_MARKER));
	return (
		marker !== undefined &&
		marker.cap === cap &&
		now.getTime() - marker.builtAt.getTime() < SITEMAP_LIST_MS
	);
}

/**
 * Build the stored list again unless it is current: the `cap` highest-scored
 * visible characters, in order, after the marker row. Choosing them reads all
 * of known_characters, which is why it happens here, once a day, and not for
 * every sitemap file a crawler asks for.
 */
async function refreshSitemapList(cap: number, now: Date, db: UserDb): Promise<void> {
	if (await sitemapListIsCurrent(cap, now, db)) return;
	await db.transaction(async (tx) => {
		// One build at a time: a second request waits here, then finds the list current.
		await tx.execute(sql`select pg_advisory_xact_lock(${SITEMAP_LIST_LOCK}::bigint)`);
		if (await sitemapListIsCurrent(cap, now, tx)) return;
		// Every row, the marker too; the condition is for databases set up to
		// refuse a delete without one.
		await tx.delete(sitemapList).where(gt(sitemapList.position, -1));
		await tx
			.insert(sitemapList)
			.values({ position: SITEMAP_MARKER, region: '', realm: '', name: '', builtAt: now, cap });
		// Times are stored without a zone, in UTC; the cast drops the Z.
		await tx.execute(sql`
			insert into sitemap_characters (position, region, realm, name, score_at, built_at, cap)
			select row_number() over (order by top.score desc, top.region, top.realm, top.name),
				top.region, top.realm, top.name, top.score_at,
				${now.toISOString()}::timestamp, ${cap}::int
			from (
				select kc.region, kc.realm, kc.name, kc.score, kc.score_at
				from known_characters kc
				where kc.score > 0 and ${hiddenFilter(sql`kc.region`, sql`kc.realm`, sql`kc.name`)}
				order by kc.score desc, kc.region, kc.realm, kc.name
				limit ${cap}::int
			) top
		`);
	});
}

/** Postgres's code for a table that does not exist. */
const UNDEFINED_TABLE = '42P01';

/**
 * Whether a query failed because a table does not exist. Drizzle wraps the
 * driver's error, so the code may be on its cause.
 */
export function isUndefinedTable(error: unknown): boolean {
	for (let e = error, depth = 0; e && typeof e === 'object' && depth < 5; depth++) {
		if ((e as { code?: unknown }).code === UNDEFINED_TABLE) return true;
		e = (e as { cause?: unknown }).cause;
	}
	return false;
}

/**
 * Answer from the stored list, built again first when it is due. Before
 * migration 0017 adds the list's table, `direct` answers from the characters
 * themselves, as the sitemap did before. Any other error is thrown: `direct`
 * sorts all of known_characters, the heaviest read there is, and a database
 * that is already failing or slow should not get it from every crawler request.
 */
async function fromSitemapList<T>(
	cap: number,
	now: Date,
	listed: (db: UserDb) => Promise<T>,
	direct: (db: UserDb) => Promise<T>
): Promise<T> {
	const db = getUserDb();
	try {
		await refreshSitemapList(cap, now, db);
		return await listed(db);
	} catch (error) {
		if (!isUndefinedTable(error)) throw error;
		console.error('[db] sitemap list table missing, reading known_characters instead:', error);
		return direct(db);
	}
}

/**
 * How many characters the sitemap lists: at most `cap`, the highest scores.
 * A character hidden since the list was built is not counted, as it is not
 * served. Its place in the list stays empty until the next build, so the
 * page it was on is one short, and up to as many characters at the very end
 * of the list can fall outside the counted pages. Counting it instead could
 * leave a last page with nothing on it.
 */
export function countSitemapCharacters(cap: number, now: Date = new Date()): Promise<number> {
	return dbOperation('countSitemapCharacters', async () => {
		if (cap <= 0) return 0;
		return fromSitemapList(
			cap,
			now,
			async (db) => {
				const [row] = await db
					.select({ n: sql<number>`count(*)::int` })
					.from(sitemapList)
					.where(
						and(
							gt(sitemapList.position, SITEMAP_MARKER),
							hiddenFilter(sitemapList.region, sitemapList.realm, sitemapList.name)
						)
					);
				return Number(row?.n ?? 0);
			},
			async (db) => {
				// Counted up to the cap and no further.
				const capped = db
					.select({ region: knownCharacters.region })
					.from(knownCharacters)
					.where(sitemapWhere())
					.limit(cap)
					.as('capped');
				const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(capped);
				return Number(row?.n ?? 0);
			}
		);
	});
}

/**
 * `limit` characters of the sitemap after the first `offset`, highest scores
 * first, so a capped sitemap keeps the most searched players. A character
 * hidden since the list was built is left out at once.
 */
export function sitemapCharacters(
	offset: number,
	limit: number,
	cap: number,
	now: Date = new Date()
): Promise<SitemapCharacter[]> {
	return dbOperation('sitemapCharacters', async () => {
		if (limit <= 0 || offset >= cap) return [];
		const last = Math.min(cap, offset + limit);
		return fromSitemapList(
			cap,
			now,
			(db) =>
				db
					.select({
						region: sitemapList.region,
						realm: sitemapList.realm,
						name: sitemapList.name,
						scoreAt: sitemapList.scoreAt
					})
					.from(sitemapList)
					.where(
						and(
							gt(sitemapList.position, offset),
							lte(sitemapList.position, last),
							hiddenFilter(sitemapList.region, sitemapList.realm, sitemapList.name)
						)
					)
					.orderBy(asc(sitemapList.position)),
			(db) =>
				db
					.select({
						region: knownCharacters.region,
						realm: knownCharacters.realm,
						name: knownCharacters.name,
						scoreAt: knownCharacters.scoreAt
					})
					.from(knownCharacters)
					.where(sitemapWhere())
					.orderBy(
						sql`${knownCharacters.score} desc`,
						asc(knownCharacters.region),
						asc(knownCharacters.realm),
						asc(knownCharacters.name)
					)
					.offset(offset)
					.limit(last - offset)
		);
	});
}

export interface DirectoryCharacter {
	region: string;
	realm: string;
	name: string;
	displayName: string;
	className: string | null;
	specName: string | null;
	score: number;
	/**
	 * Place in the sitemap's order, counted from 1. From the stored list this
	 * is the list position, so a character hidden since the list was built
	 * leaves a gap instead of shifting everyone after it onto the next page's
	 * numbers.
	 */
	rank: number;
}

/**
 * The same characters as `sitemapCharacters`, with what a list shows of each:
 * the pages of /character/top, which give every character in the sitemap a
 * link from inside the site.
 */
export function directoryCharacters(
	offset: number,
	limit: number,
	cap: number,
	now: Date = new Date()
): Promise<DirectoryCharacter[]> {
	return dbOperation('directoryCharacters', async () => {
		if (limit <= 0 || offset >= cap) return [];
		const last = Math.min(cap, offset + limit);
		const columns = {
			region: knownCharacters.region,
			realm: knownCharacters.realm,
			name: knownCharacters.name,
			displayName: knownCharacters.displayName,
			className: knownCharacters.className,
			specName: knownCharacters.specName,
			score: sql<number>`coalesce(${knownCharacters.score}, 0)`
		};
		const rows = await fromSitemapList(
			cap,
			now,
			(db) =>
				db
					.select({ ...columns, rank: sitemapList.position })
					.from(sitemapList)
					.innerJoin(
						knownCharacters,
						and(
							eq(knownCharacters.region, sitemapList.region),
							eq(knownCharacters.realm, sitemapList.realm),
							eq(knownCharacters.name, sitemapList.name)
						)
					)
					.where(
						and(
							gt(sitemapList.position, offset),
							lte(sitemapList.position, last),
							hiddenFilter(sitemapList.region, sitemapList.realm, sitemapList.name)
						)
					)
					.orderBy(asc(sitemapList.position)),
			async (db) => {
				const read = await db
					.select(columns)
					.from(knownCharacters)
					.where(sitemapWhere())
					.orderBy(
						sql`${knownCharacters.score} desc`,
						asc(knownCharacters.region),
						asc(knownCharacters.realm),
						asc(knownCharacters.name)
					)
					.offset(offset)
					.limit(last - offset);
				// Read live, without a list: the place on this page is the rank.
				return read.map((row, index) => ({ ...row, rank: offset + index + 1 }));
			}
		);
		return rows.map((row) => ({ ...row, score: Number(row.score), rank: Number(row.rank) }));
	});
}

/**
 * Whether a character is on the sitemap's stored list, as it was last built.
 * 'unknown' when there is no list to go by: it was never built, or the table
 * does not exist yet (before migration 0017).
 */
export type SitemapListing = 'listed' | 'unlisted' | 'unknown';

/**
 * Whether a character is listed. Unlike other reads here it never throws: a
 * failed read is logged and answers 'unknown'. A crawler's request asks this
 * before it loads a character page, and the page still loads without an
 * answer (by the once-a-day rule for characters not known to be unlisted).
 * The read is one indexed lookup, so answering 'unknown' adds no heavy query.
 */
export async function sitemapListing(
	key: CharacterKey,
	db: UserDb = getUserDb()
): Promise<SitemapListing> {
	try {
		const [row] = rowsOf<{ listed: boolean; built: boolean }>(
			await db.execute(sql`
				select
					exists (
						select 1 from sitemap_characters
						where region = ${key.region} and realm = ${key.realm} and name = ${key.name}
							and position > ${SITEMAP_MARKER}
					) as listed,
					exists (select 1 from sitemap_characters) as built
			`)
		);
		if (!row?.built) return 'unknown';
		return row.listed ? 'listed' : 'unlisted';
	} catch (error) {
		if (isUndefinedTable(error)) return 'unknown';
		console.error('[db] sitemapListing failed, treating the list as unknown:', error);
		return 'unknown';
	}
}

/** What the database knows of a character without its profile: from rosters and leaderboards. */
export interface KnownCharacter {
	displayName: string;
	className: string | null;
	specName: string | null;
	level: number | null;
	score: number | null;
}

export function getKnownCharacter(
	key: CharacterKey,
	db: UserDb = getUserDb()
): Promise<KnownCharacter | null> {
	return dbOperation('getKnownCharacter', async () => {
		const [row] = await db
			.select({
				displayName: knownCharacters.displayName,
				className: knownCharacters.className,
				specName: knownCharacters.specName,
				level: knownCharacters.level,
				score: knownCharacters.score
			})
			.from(knownCharacters)
			.where(
				and(
					eq(knownCharacters.region, key.region),
					eq(knownCharacters.realm, key.realm),
					eq(knownCharacters.name, key.name)
				)
			);
		return row ?? null;
	});
}
