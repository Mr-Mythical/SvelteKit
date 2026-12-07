/**
 * Characters found on Blizzard's Mythic+ leaderboards and on profile visits:
 * crawl state, runs with their members, scores, ranks, "played with" and the
 * character sitemap. Hidden characters (character_hidden) never show up in
 * ranks, "played with" lists or the sitemap.
 */
import { and, asc, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { getUserDb } from './userDb';
import {
	collectorState,
	knownCharacters,
	leaderboardRunMembers,
	leaderboardRuns
} from './userSchema';
import { dbOperation } from './_helpers';
import type { CharacterKey, UserDb } from './characterSnapshots';
import type { LeaderboardRun } from '$lib/server/leaderboards';
import { specById } from '$lib/data/specIds';

export interface CollectorState {
	period: number;
	realmIds: number[];
	cursor: number;
	updatedAt: Date;
}

export function getCollectorState(region: string): Promise<CollectorState | null> {
	return dbOperation('getCollectorState', async () => {
		const [row] = await getUserDb()
			.select()
			.from(collectorState)
			.where(eq(collectorState.region, region));
		return row
			? {
					period: row.period,
					realmIds: row.realmIds as number[],
					cursor: row.cursor,
					updatedAt: row.updatedAt
				}
			: null;
	});
}

export function saveCollectorState(region: string, state: CollectorState): Promise<void> {
	return dbOperation('saveCollectorState', async () => {
		const values = { ...state, region };
		await getUserDb()
			.insert(collectorState)
			.values(values)
			.onConflictDoUpdate({ target: collectorState.region, set: state });
	});
}

// Rows per insert statement, well under Postgres' 65,535 parameter limit.
const RUN_CHUNK = 1000;
const ROW_CHUNK = 2000;

export const hiddenFilter = (region: unknown, realm: unknown, name: unknown) =>
	sql`not exists (select 1 from character_hidden h where h.region = ${region} and h.realm = ${realm} and h.name = ${name})`;

/**
 * Store runs (each once, however many realm leaderboards list it) and their
 * members, and add or refresh every member in known_characters.
 * Returns how many characters were seen.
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

		// One row per run: a statement may not update the same row twice.
		const unique = new Map<string, LeaderboardRun>();
		for (const run of runs) unique.set(runKey(run.dungeonId, run.completedAt, run.durationMs), run);
		const allRuns = [...unique.values()];

		const ids = new Map<string, number>();
		for (let i = 0; i < allRuns.length; i += RUN_CHUNK) {
			const stored = await db
				.insert(leaderboardRuns)
				.values(
					allRuns.slice(i, i + RUN_CHUNK).map((run) => ({
						region,
						period,
						dungeonId: run.dungeonId,
						keystoneLevel: run.keystoneLevel,
						durationMs: run.durationMs,
						completedAt: run.completedAt
					}))
				)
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
			for (const row of stored)
				ids.set(runKey(row.dungeonId, row.completedAt, row.durationMs), row.id);
		}

		const members = new Map<string, typeof leaderboardRunMembers.$inferInsert>();
		const seen = new Map<string, typeof knownCharacters.$inferInsert>();
		for (const [key, run] of unique) {
			const runId = ids.get(key);
			if (runId === undefined) continue;
			for (const m of run.members) {
				const realm = m.realmSlug.toLowerCase();
				const name = m.name.toLowerCase();
				members.set(`${runId}/${realm}/${name}`, { runId, region, realm, name, specId: m.specId });
				const spec = specById(m.specId);
				seen.set(`${realm}/${name}`, {
					region,
					realm,
					name,
					displayName: m.name,
					className: spec?.className ?? null,
					specName: spec?.specName ?? null,
					lastSeenAt: now
				});
			}
		}

		const memberRows = [...members.values()];
		for (let i = 0; i < memberRows.length; i += ROW_CHUNK) {
			await db
				.insert(leaderboardRunMembers)
				.values(memberRows.slice(i, i + ROW_CHUNK))
				.onConflictDoNothing();
		}

		const characterRows = [...seen.values()];
		for (let i = 0; i < characterRows.length; i += ROW_CHUNK) {
			await db
				.insert(knownCharacters)
				.values(characterRows.slice(i, i + ROW_CHUNK))
				.onConflictDoUpdate({
					target: [knownCharacters.region, knownCharacters.realm, knownCharacters.name],
					set: {
						displayName: sql`excluded.display_name`,
						className: sql`coalesce(excluded.class_name, ${knownCharacters.className})`,
						specName: sql`coalesce(excluded.spec_name, ${knownCharacters.specName})`,
						lastSeenAt: sql`excluded.last_seen_at`
					}
				});
		}
		return characterRows.length;
	});
}

/** Runs older than `before` go, with their members. */
export function pruneLeaderboardRuns(before: Date): Promise<void> {
	return dbOperation('pruneLeaderboardRuns', async () => {
		await getUserDb().delete(leaderboardRuns).where(lt(leaderboardRuns.completedAt, before));
	});
}

/** Record a character from a profile view with its current score. */
export function noteKnownCharacter(
	key: CharacterKey,
	info: { displayName: string; className: string | null; specName: string | null; score: number },
	now: Date = new Date()
): Promise<void> {
	return dbOperation('noteKnownCharacter', async () => {
		const values = { ...key, ...info, scoreAt: now, lastSeenAt: now };
		await getUserDb()
			.insert(knownCharacters)
			.values(values)
			.onConflictDoUpdate({
				target: [knownCharacters.region, knownCharacters.realm, knownCharacters.name],
				set: { ...info, scoreAt: now, lastSeenAt: now }
			});
	});
}

/** Characters whose score is missing or older than `staleBefore`, oldest first. */
export function charactersDueScore(
	region: string,
	staleBefore: Date,
	limit: number
): Promise<CharacterKey[]> {
	return dbOperation('charactersDueScore', async () => {
		return getUserDb()
			.select({
				region: knownCharacters.region,
				realm: knownCharacters.realm,
				name: knownCharacters.name
			})
			.from(knownCharacters)
			.where(
				and(
					eq(knownCharacters.region, region),
					or(isNull(knownCharacters.scoreAt), lt(knownCharacters.scoreAt, staleBefore))
				)
			)
			.orderBy(sql`${knownCharacters.scoreAt} asc nulls first`, asc(knownCharacters.name))
			.limit(limit);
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

export interface CharacterRanks {
	realm: { rank: number; of: number };
	spec: { rank: number; of: number; className: string; specName: string } | null;
}

export interface KnownScore {
	score: number | null;
	className: string | null;
}

/** Latest stored scores for these characters, keyed `region:realm:name` (lowercase). */
export function knownScores(
	keys: CharacterKey[],
	db: UserDb = getUserDb()
): Promise<Map<string, KnownScore>> {
	return dbOperation('knownScores', async () => {
		const found = new Map<string, KnownScore>();
		if (keys.length === 0) return found;
		const k = knownCharacters;
		const rows = await db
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
					...keys.map((key) =>
						and(eq(k.region, key.region), eq(k.realm, key.realm), eq(k.name, key.name))
					)
				)
			);
		for (const row of rows) {
			found.set(`${row.region}:${row.realm}:${row.name}`, {
				score: row.score,
				className: row.className
			});
		}
		return found;
	});
}

/**
 * Rank among tracked characters with a score: on the realm, and among the
 * same spec in the region. `score` is the character's current score.
 */
export function characterRanks(
	key: CharacterKey,
	score: number,
	spec: { className: string; specName: string } | null,
	db: UserDb = getUserDb()
): Promise<CharacterRanks> {
	return dbOperation('characterRanks', async () => {
		const k = knownCharacters;
		const notSelf = sql`not (${k.realm} = ${key.realm} and ${k.name} = ${key.name})`;
		const visible = hiddenFilter(k.region, k.realm, k.name);

		const [realm] = await db
			.select({
				above: sql<number>`count(*) filter (where ${k.score} > ${score})::int`,
				total: sql<number>`count(*)::int`
			})
			.from(k)
			.where(
				and(eq(k.region, key.region), eq(k.realm, key.realm), sql`${k.score} > 0`, notSelf, visible)
			);

		let specRank: CharacterRanks['spec'] = null;
		if (spec) {
			const [row] = await db
				.select({
					above: sql<number>`count(*) filter (where ${k.score} > ${score})::int`,
					total: sql<number>`count(*)::int`
				})
				.from(k)
				.where(
					and(
						eq(k.region, key.region),
						eq(k.className, spec.className),
						eq(k.specName, spec.specName),
						sql`${k.score} > 0`,
						notSelf,
						visible
					)
				);
			specRank = { rank: row.above + 1, of: row.total + 1, ...spec };
		}

		return { realm: { rank: realm.above + 1, of: realm.total + 1 }, spec: specRank };
	});
}

export interface PlayedWith {
	realm: string;
	name: string;
	displayName: string;
	className: string | null;
	runs: number;
}

/** Characters who shared the most leaderboard runs with this one. */
export function playedWith(key: CharacterKey, limit = 6): Promise<PlayedWith[]> {
	return dbOperation('playedWith', async () => {
		const result = await getUserDb().execute(sql`
			select m2.realm, m2.name,
				coalesce(kc.display_name, m2.name) as display_name,
				kc.class_name,
				count(*)::int as runs
			from ${leaderboardRunMembers} m1
			join ${leaderboardRunMembers} m2
				on m2.run_id = m1.run_id and not (m2.realm = m1.realm and m2.name = m1.name)
			left join ${knownCharacters} kc
				on kc.region = m2.region and kc.realm = m2.realm and kc.name = m2.name
			where m1.region = ${key.region} and m1.realm = ${key.realm} and m1.name = ${key.name}
				and ${hiddenFilter(sql`m2.region`, sql`m2.realm`, sql`m2.name`)}
			group by m2.realm, m2.name, kc.display_name, kc.class_name
			order by runs desc, m2.name asc
			limit ${limit}
		`);
		const rows = (Array.isArray(result) ? result : (result as { rows: unknown[] }).rows) as {
			realm: string;
			name: string;
			display_name: string;
			class_name: string | null;
			runs: number;
		}[];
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

const sitemapWhere = () =>
	and(
		sql`${knownCharacters.score} > 0`,
		hiddenFilter(knownCharacters.region, knownCharacters.realm, knownCharacters.name)
	);

export function countSitemapCharacters(): Promise<number> {
	return dbOperation('countSitemapCharacters', async () => {
		const [row] = await getUserDb()
			.select({ n: sql<number>`count(*)::int` })
			.from(knownCharacters)
			.where(sitemapWhere());
		return Number(row?.n ?? 0);
	});
}

/** Highest scores first, so a capped sitemap keeps the most searched players. */
export function sitemapCharacters(offset: number, limit: number): Promise<SitemapCharacter[]> {
	return dbOperation('sitemapCharacters', async () => {
		return getUserDb()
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
			.limit(limit);
	});
}
