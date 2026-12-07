/**
 * The highest keys timed in a region since a date, from the Blizzard
 * leaderboard runs the collector stores. Only the season's dungeons count,
 * keys over time are left out, and hidden characters never appear among the
 * members.
 */
import { sql } from 'drizzle-orm';
import { getUserDb } from './userDb';
import { knownCharacters, leaderboardRunMembers, leaderboardRuns } from './userSchema';
import { dbOperation } from './_helpers';
import { hiddenFilter } from './playerCollection';
import { SEASON_DUNGEONS } from '$lib/data/season';
import { specById, specRole, type SpecRole } from '$lib/data/specIds';

export interface TopRunMember {
	/** Realm slug. */
	realm: string;
	/** Lowercase name. */
	name: string;
	displayName: string;
	className: string | null;
	specName: string | null;
	role: SpecRole | null;
}

export interface TopRun {
	id: number;
	dungeonId: number;
	level: number;
	durationMs: number;
	completedAt: Date;
	members: TopRunMember[];
}

interface Row {
	id: number;
	dungeon_id: number;
	keystone_level: number;
	duration_ms: number;
	completed_ms: number;
	realm: string | null;
	name: string | null;
	spec_id: number | null;
	display_name: string | null;
	class_name: string | null;
}

/**
 * Highest level first; at the same level the key with the most time to
 * spare, then the earliest.
 */
export function topRunsSince(region: string, since: Date, limit: number): Promise<TopRun[]> {
	return dbOperation('topRunsSince', async () => {
		const timers = sql.join(
			SEASON_DUNGEONS.map((d) => sql`(${d.id}::int, ${d.timerMs}::int)`),
			sql`, `
		);
		const result = await getUserDb().execute(sql`
			with timers(dungeon_id, timer_ms) as (values ${timers}),
			top as (
				select r.id, r.dungeon_id, r.keystone_level, r.duration_ms, r.completed_at
				from ${leaderboardRuns} r
				join timers t on t.dungeon_id = r.dungeon_id
				where r.region = ${region}
					and r.completed_at >= ${since.toISOString()}::timestamp
					and r.duration_ms <= t.timer_ms
				order by r.keystone_level desc,
					r.duration_ms::float8 / t.timer_ms asc,
					r.completed_at asc,
					r.id asc
				limit ${limit}
			)
			select top.id, top.dungeon_id, top.keystone_level, top.duration_ms,
				(extract(epoch from top.completed_at) * 1000)::float8 as completed_ms,
				m.realm, m.name, m.spec_id,
				coalesce(kc.display_name, m.name) as display_name,
				kc.class_name
			from top
			left join ${leaderboardRunMembers} m
				on m.run_id = top.id
				and ${hiddenFilter(sql`m.region`, sql`m.realm`, sql`m.name`)}
			left join ${knownCharacters} kc
				on kc.region = m.region and kc.realm = m.realm and kc.name = m.name
		`);
		const rows = (Array.isArray(result) ? result : (result as { rows: unknown[] }).rows) as Row[];

		const runs = new Map<number, TopRun>();
		for (const row of rows) {
			const id = Number(row.id);
			let run = runs.get(id);
			if (!run) {
				run = {
					id,
					dungeonId: Number(row.dungeon_id),
					level: Number(row.keystone_level),
					durationMs: Number(row.duration_ms),
					completedAt: new Date(Number(row.completed_ms)),
					members: []
				};
				runs.set(id, run);
			}
			if (row.realm && row.name) {
				const spec = specById(row.spec_id);
				run.members.push({
					realm: row.realm,
					name: row.name,
					displayName: row.display_name ?? row.name,
					className: spec?.className ?? row.class_name ?? null,
					specName: spec?.specName ?? null,
					role: specRole(row.spec_id)
				});
			}
		}
		for (const run of runs.values()) {
			run.members.sort(
				(a, b) =>
					ROLE_ORDER[a.role ?? 'none'] - ROLE_ORDER[b.role ?? 'none'] ||
					a.displayName.localeCompare(b.displayName)
			);
		}
		return [...runs.values()].sort(
			(a, b) =>
				b.level - a.level ||
				a.durationMs / timerOf(a.dungeonId) - b.durationMs / timerOf(b.dungeonId) ||
				a.completedAt.getTime() - b.completedAt.getTime() ||
				a.id - b.id
		);
	});
}

/** Tank, healer, then damage, as the game lists a group. */
const ROLE_ORDER: Record<SpecRole | 'none', number> = { tank: 0, healer: 1, dps: 2, none: 3 };
const timerById = new Map(SEASON_DUNGEONS.map((d) => [d.id, d.timerMs]));
const timerOf = (id: number) => timerById.get(id) ?? Infinity;
