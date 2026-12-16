// src/lib/data/characterData.ts
//
// Framework-agnostic data fetchers for character data. These return raw,
// normalized data objects and *do not* import any Svelte stores or UI helpers
// (toast / popup state). Callers in the component layer wire the result into
// stores or UI feedback as appropriate.
import { dungeonCount, dungeons, Dungeons, type Run } from '$lib/types/dungeons';

/** One row of the calculator: the same shape as the calculator's own `Run`. */
export type DungeonRun = Run;

/**
 * The calculator's starting rows: every season dungeon, unplayed, with the
 * one-star default the rest of the calculator uses.
 */
export function emptyDungeonRuns(): DungeonRun[] {
	return new Dungeons().runs;
}

/**
 * Battle.net lists only the dungeons a character has run. The other rows get
 * the season dungeons that are missing, unplayed and one-star like a fresh
 * table, so each row can be planned and is kept in share links.
 */
function withMissingDungeons(runs: DungeonRun[]): DungeonRun[] {
	const used = new Set(runs.map((run) => run.dungeon));
	const missing = dungeons.filter((d) => !used.has(d.value));
	const rows = [...runs];
	for (const dungeon of missing) {
		if (rows.length >= dungeonCount) break;
		rows.push({
			dungeon: dungeon.value,
			short_name: dungeon.short_name,
			mythic_level: 0,
			par_time_ms: 0,
			num_keystone_upgrades: 1,
			score: 0
		});
	}
	return rows;
}

/** The JSON body, or undefined when it is not JSON (a proxy's error page, a cut-off body). */
async function jsonBody<T>(response: Response): Promise<T | undefined> {
	try {
		return (await response.json()) as T;
	} catch {
		return undefined;
	}
}

export type FetchRunsResult =
	| { kind: 'ok'; runs: DungeonRun[] }
	| { kind: 'empty' }
	| { kind: 'error'; status: number };

/**
 * Fetch a character's best Mythic+ runs this season (from Battle.net, via
 * `/api/character-runs`).
 * Returns a discriminated union — the caller decides whether to toast or
 * update a store. Pure (other than the fetch itself) and store-free.
 *
 * @throws Never — network failures are surfaced as `{ kind: 'error', status: 0 }`,
 * and a body that is not JSON as `{ kind: 'error' }` with the response status.
 */
export async function fetchRuns(
	region: string,
	realm: string,
	characterName: string
): Promise<FetchRunsResult> {
	const url =
		`/api/character-runs?name=${encodeURIComponent(characterName)}` +
		`&region=${encodeURIComponent(region)}` +
		`&realm=${encodeURIComponent(realm)}`;

	let response: Response;
	try {
		response = await fetch(url);
	} catch {
		return { kind: 'error', status: 0 };
	}

	if (!response.ok) {
		return { kind: 'error', status: response.status };
	}

	const data = await jsonBody<{ runs?: DungeonRun[] } | null>(response);
	if (!data) return { kind: 'error', status: response.status };
	if (!data.runs?.length) return { kind: 'empty' };

	const mappedRuns: DungeonRun[] = data.runs.slice(0, dungeonCount).map((run) => ({
		dungeon: run.dungeon,
		short_name: run.short_name || '',
		mythic_level: run.mythic_level ?? 0,
		par_time_ms: run.par_time_ms ?? 0,
		num_keystone_upgrades: run.num_keystone_upgrades ?? 0,
		score: run.score ?? 0
	}));

	return { kind: 'ok', runs: withMissingDungeons(mappedRuns) };
}

export type FetchWowSummaryResult<T = unknown> =
	| { kind: 'ok'; summary: T }
	| { kind: 'error'; status: number };

/**
 * Fetch Blizzard WoW character summary from `/api/blizzard`. Returns the
 * raw summary payload on success; callers decide whether to update a store.
 *
 * @throws Never — network failures, non-OK responses and a body that is not
 *         JSON are surfaced as `{ kind: 'error' }`.
 */
export async function fetchWowSummary<T = unknown>(
	region: string,
	realm: string,
	characterName: string
): Promise<FetchWowSummaryResult<T>> {
	const url = `/api/blizzard?name=${encodeURIComponent(characterName)}&region=${encodeURIComponent(region)}&realm=${encodeURIComponent(realm)}`;

	let response: Response;
	try {
		response = await fetch(url);
	} catch {
		return { kind: 'error', status: 0 };
	}

	if (!response.ok) {
		return { kind: 'error', status: response.status };
	}

	const summary = await jsonBody<T>(response);
	if (summary === undefined) return { kind: 'error', status: response.status };
	return { kind: 'ok', summary };
}
