import { getRaidDb } from '$lib/db';
import { specPerformance } from '$lib/db/schema';
import { and, desc, eq, inArray, isNotNull, ne, notInArray, sql, type SQL } from 'drizzle-orm';

export const HEALER_SPECS = [
	'Restoration',
	'Holy',
	'Mistweaver',
	'Discipline',
	'Preservation'
] as const;
export const TANK_SPECS = ['Blood', 'Protection', 'Brewmaster', 'Guardian', 'Vengeance'] as const;

export type Role = 'dps' | 'tank' | 'healer';
export type Metric = 'dps' | 'hps';
export type FightFilter = 'kills_wipes' | 'kills_no_deaths' | 'kills_all' | null;

export interface TopPlayersQuery {
	encounterId: number;
	difficulty: number | null;
	fightFilter: FightFilter;
	role: Role;
	metric: Metric;
}

export interface TopPlayerRow {
	id: number;
	player_name: string | null;
	spec_icon: string;
	dps: number;
	hps: number;
	damage_done: number;
	healing_done: number;
	report_url: string;
	is_kill: boolean | null;
	death_count: number | null;
}

/** The spec part of a spec icon ("Paladin-Holy" → "holy"), as the SQL filters read it. */
const specOf = sql`lower(split_part(${specPerformance.specIcon}, '-', 2))`;

function lowered(specs: readonly string[]): string[] {
	return specs.map((s) => s.toLowerCase());
}

/** Rows of the role's specs only, so the database does the role filtering. */
function roleCondition(role: Role): SQL {
	switch (role) {
		case 'healer':
			return inArray(specOf, lowered(HEALER_SPECS));
		case 'tank':
			return inArray(specOf, lowered(TANK_SPECS));
		case 'dps':
			return and(
				ne(specOf, ''),
				notInArray(specOf, [...lowered(HEALER_SPECS), ...lowered(TANK_SPECS)])
			) as SQL;
	}
}

function buildWhere(query: TopPlayersQuery): SQL[] {
	const conditions: SQL[] = [
		eq(specPerformance.encounterId, query.encounterId),
		// A nameless row can't be told apart from another, so it can't be ranked.
		isNotNull(specPerformance.playerName),
		roleCondition(query.role)
	];

	if (query.difficulty !== null) {
		conditions.push(eq(specPerformance.difficulty, query.difficulty));
	}

	switch (query.fightFilter) {
		case 'kills_wipes':
			// Kills and wipes: every fight, as /api/spec-statistics reads it.
			break;
		case 'kills_no_deaths': {
			const kill = and(eq(specPerformance.isKill, true), eq(specPerformance.deathCount, 0));
			if (kill) conditions.push(kill);
			break;
		}
		case 'kills_all':
			conditions.push(eq(specPerformance.isKill, true));
			break;
		case null:
			break;
	}

	return conditions;
}

/** Rows read for the dedup pass: the best few thousand of the role. */
const ROW_LIMIT = 2000;

export async function getTopPlayers(query: TopPlayersQuery): Promise<TopPlayerRow[]> {
	const database = getRaidDb();
	const orderByColumn = query.metric === 'hps' ? specPerformance.hps : specPerformance.dps;

	// The role is filtered in SQL, so every role reads a bounded set.
	const results = await database
		.select({
			id: specPerformance.id,
			region: specPerformance.region,
			player_name: specPerformance.playerName,
			spec_icon: specPerformance.specIcon,
			dps: specPerformance.dps,
			hps: specPerformance.hps,
			damage_done: specPerformance.damageDone,
			healing_done: specPerformance.healingDone,
			report_code: specPerformance.reportCode,
			fight_id: specPerformance.fightId,
			is_kill: specPerformance.isKill,
			death_count: specPerformance.deathCount
		})
		.from(specPerformance)
		.where(and(...buildWhere(query)))
		.orderBy(desc(orderByColumn))
		.limit(ROW_LIMIT);

	return bestPerPlayer(results, query.metric).slice(0, 50);
}

/** One spec_performance row as getTopPlayers reads it. */
export interface PerformanceRow {
	id: number;
	region: string;
	player_name: string | null;
	spec_icon: string;
	dps: number | null;
	hps: number | null;
	damage_done: number | null;
	healing_done: number | null;
	report_code: string;
	fight_id: number;
	is_kill: boolean | null;
	death_count: number | null;
}

/**
 * Each player's best row per spec, best first. Players are told apart by
 * region as well as name: the same name on US and EU is two players. Names
 * are not realm-qualified in this table, so same-named players on two realms
 * of one region still merge.
 */
export function bestPerPlayer(rows: PerformanceRow[], metric: Metric): TopPlayerRow[] {
	const best = new Map<string, PerformanceRow>();
	for (const row of rows) {
		if (row.player_name === null) continue;
		const key = `${row.region}:${row.player_name}:${row.spec_icon}`;
		const existing = best.get(key);
		if (!existing || (row[metric] ?? 0) > (existing[metric] ?? 0)) best.set(key, row);
	}
	return [...best.values()]
		.sort((a, b) => (b[metric] ?? 0) - (a[metric] ?? 0))
		.map((r) => ({
			id: r.id,
			player_name: r.player_name,
			spec_icon: r.spec_icon,
			dps: r.dps ?? 0,
			hps: r.hps ?? 0,
			damage_done: r.damage_done ?? 0,
			healing_done: r.healing_done ?? 0,
			report_url: `https://www.warcraftlogs.com/reports/${r.report_code}#fight=${r.fight_id}`,
			is_kill: r.is_kill,
			death_count: r.death_count
		}));
}
