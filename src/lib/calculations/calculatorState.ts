/**
 * Pure helpers for the score calculator: the share-link format for runs, the
 * score limits, and how typed or linked scores are read. They live here, not
 * in the components, so the server load, the calculator and the home page
 * planner read a score the same way, and so the link format has tests.
 */
import { Dungeons, dungeons, type Run } from '$lib/types/dungeons';
import { KEYSTONE_SCORING, scoreFormula } from './keystoneCalculations';

/**
 * Highest key level the calculator's stepper goes to. Share links write the
 * level as two digits, so anything above 99 could not be read back.
 */
export const MAX_KEY_LEVEL = 99;

/**
 * Highest target the calculator pages plan: every dungeon at +29 (8 × +29 =
 * 4960). Pages cap a target here and say it is the highest plan.
 * `computeRunLevelsForScore` itself searches up to +30 and lays out anything
 * above every dungeon at +30 as that, so it never returns an empty plan; this
 * cap is the pages' choice, not a limit of the planner.
 */
export const MAX_PLANNABLE_SCORE =
	KEYSTONE_SCORING.DUNGEONS_PER_SEASON * scoreFormula(KEYSTONE_SCORING.MAX_LEVEL_SEARCH - 1);

/**
 * Lowest score goal a player can set. The score-goals API, the character
 * page and Discord's /plan accept the same range, so a goal is valid
 * everywhere or nowhere.
 */
export const MIN_TARGET_SCORE = 1;

/** Highest score goal a player can track. The score-goals API uses the same cap. */
export const MAX_TARGET_SCORE = 5000;

/**
 * Reads `?score=` the same way everywhere: whole digits only, above zero and
 * no higher than the planner can plan. Anything else is no score at all, so
 * `?score=1e3` or `?score=1500.7` never reach a page title.
 */
export function parseScoreParam(value: string | null | undefined): number | null {
	if (!value || !/^\d+$/.test(value)) return null;
	const score = Number(value);
	return score > 0 && score <= MAX_PLANNABLE_SCORE ? score : null;
}

/**
 * Reads `?score=` in the calculator itself. Same strict digits as
 * `parseScoreParam`, but up to the highest goal a player can track, so a link
 * such as `?score=5000` is planned (capped at the highest plan, with a hint)
 * the same way a typed 5000 is, instead of being ignored.
 */
export function parseTargetParam(value: string | null | undefined): number | null {
	if (!value || !/^\d+$/.test(value)) return null;
	const score = Number(value);
	return score > 0 && score <= MAX_TARGET_SCORE ? score : null;
}

/**
 * Reads a score a player typed. Players paste scores such as "2,487.3" from
 * add-ons, so commas and spaces are dropped and decimals are rounded rather
 * than having their digits run together. Returns null for anything that is
 * not a positive number. Callers apply their own upper limit.
 */
export function parseScoreInput(text: string): number | null {
	const cleaned = text.replace(/[,\s]/g, '');
	if (!cleaned) return null;
	const n = Math.round(parseFloat(cleaned));
	return Number.isFinite(n) && n > 0 ? n : null;
}

/** How the total compares with the goal, worded for the readout. */
export function goalDelta(total: number, goal: number): { text: string; reached: boolean } {
	const difference = total - goal;
	if (difference >= 0 && Math.round(difference) === 0)
		return { text: 'Goal reached', reached: true };
	if (difference > 0) return { text: `+${Math.round(difference)} over goal`, reached: true };
	return { text: `${Math.ceil(-difference)} to go`, reached: false };
}

// ---- Share links ----
//
// Each run is the dungeon's short name, the level as two digits and the stars
// as one digit (0 = over time, 1-3 = timed), e.g. "KR152". A score that is not
// exactly the formula's value follows as a signed difference: "-4.2" means 4.2
// more (older links only ever wrote this one) and "m120.0" means 120 less, as
// for a run that went over time. The markers are lower-case or punctuation, so
// they never clash with the upper-case short names.

/** Differences smaller than this are rounding, not a real score difference. */
const SCORE_TOLERANCE = 0.1;

export interface SharedRun {
	dungeon: string;
	short_name: string;
	mythic_level: number;
	num_keystone_upgrades: number;
	score: number;
}

function knownDungeon(value: string) {
	return dungeons.find((d) => d.value === value) ?? null;
}

/** Writes the rows that have a dungeon and a level into a share-link value. */
export function encodeRuns(runs: Run[]): string {
	let encoded = '';
	for (const run of runs) {
		const dungeon = knownDungeon(run.dungeon);
		if (!dungeon || run.mythic_level <= 0) continue;
		const level = Math.min(MAX_KEY_LEVEL, Math.max(0, Math.round(run.mythic_level)));
		const stars = Math.min(3, Math.max(0, Math.round(run.num_keystone_upgrades)));
		let part = `${dungeon.short_name}${String(level).padStart(2, '0')}${stars}`;
		const difference = run.score - scoreFormula(level, stars);
		if (Math.abs(difference) > SCORE_TOLERANCE) {
			part += difference > 0 ? `-${difference.toFixed(1)}` : `m${(-difference).toFixed(1)}`;
		}
		encoded += part;
	}
	return encoded;
}

/** Reads a number of digits with at most one decimal point, starting at `start`. */
function readNumber(text: string, start: number): { value: number; end: number } {
	let end = start;
	let seenDot = false;
	while (end < text.length) {
		const char = text.charAt(end);
		if (char >= '0' && char <= '9') end++;
		else if (char === '.' && !seenDot) {
			seenDot = true;
			end++;
		} else break;
	}
	const value = parseFloat(text.substring(start, end));
	return { value: Number.isFinite(value) ? value : 0, end };
}

/**
 * Reads a share-link value back into runs, in the order they were written.
 * Parts that do not parse (an unknown name, a level outside 2-99, stars
 * outside 0-3) are skipped. A dungeon that appears twice keeps its first run.
 */
export function decodeRuns(param: string): SharedRun[] {
	const runs: SharedRun[] = [];
	const seen = new Set<string>();
	let i = 0;
	while (i < param.length) {
		const dungeon = dungeons.find((d) => param.startsWith(d.short_name, i));
		if (!dungeon) {
			i++;
			continue;
		}
		const at = i + dungeon.short_name.length;
		const levelText = param.substring(at, at + 2);
		const starsText = param.substring(at + 2, at + 3);
		let next = at + 3;

		let difference = 0;
		const marker = param.charAt(next);
		if (marker === '-' || marker === 'm') {
			const read = readNumber(param, next + 1);
			difference = marker === '-' ? read.value : -read.value;
			next = read.end;
		}
		i = next;

		if (!/^\d{2}$/.test(levelText) || !/^[0-3]$/.test(starsText)) continue;
		const level = Number(levelText);
		const stars = Number(starsText);
		if (level < KEYSTONE_SCORING.MIN_TIMED_LEVEL || level > MAX_KEY_LEVEL) continue;
		if (seen.has(dungeon.value)) continue;
		seen.add(dungeon.value);

		runs.push({
			dungeon: dungeon.value,
			short_name: dungeon.short_name,
			mythic_level: level,
			num_keystone_upgrades: stars,
			score: Math.max(0, scoreFormula(level, stars) + difference)
		});
	}
	return runs;
}

/**
 * The calculator's eight rows for a share-link value: one row per dungeon in
 * the season's order, each linked run on its own dungeon's row, so no dungeon
 * is left out or shown twice.
 */
export function rowsFromParam(param: string): Run[] {
	const rows = new Dungeons().runs;
	for (const run of decodeRuns(param)) {
		const row = rows.find((r) => r.dungeon === run.dungeon);
		if (!row) continue;
		row.mythic_level = run.mythic_level;
		row.num_keystone_upgrades = run.num_keystone_upgrades;
		row.score = run.score;
	}
	return rows;
}

/**
 * Puts a dungeon on row `index`. Mythic+ counts one best run per dungeon, so
 * if another row already has that dungeon the two rows swap dungeons rather
 * than both counting the same one.
 */
export function assignDungeon(runs: Run[], index: number, value: string): Run[] {
	const next = runs.map((r) => ({ ...r }));
	const target = next[index];
	if (!target) return next;
	const other = next.findIndex((r, i) => i !== index && r.dungeon === value);
	if (other !== -1) {
		next[other].dungeon = target.dungeon;
		next[other].short_name = target.short_name;
	}
	target.dungeon = value;
	target.short_name = knownDungeon(value)?.short_name ?? '';
	return next;
}

// ---- The calculator's query string ----

/**
 * The team planner on the calculator page keeps its own state in `team` and
 * `teamLevel`. Those are not part of the calculator's saved state.
 */
export const TEAM_PARAMS = ['team', 'teamLevel'] as const;

/** A query string without the team planner's params: what the calculator saves. */
export function withoutTeamParams(search: string): string {
	const params = new URLSearchParams(search);
	for (const name of TEAM_PARAMS) params.delete(name);
	return params.toString();
}

/**
 * The calculator's `saved` params with the team planner's params from
 * `currentSearch` added back, so restoring the calculator never drops a team.
 */
export function withTeamParamsFrom(saved: string, currentSearch: string): string {
	const params = new URLSearchParams(withoutTeamParams(saved));
	const current = new URLSearchParams(currentSearch);
	for (const name of TEAM_PARAMS) {
		for (const value of current.getAll(name)) params.append(name, value);
	}
	return params.toString();
}

/** A calculator address that loads this character, keeping what else it holds (the team). */
export function characterHref(
	href: string,
	character: { characterName: string; region: string; realm: string }
): string {
	const url = new URL(href);
	url.searchParams.delete('runs');
	url.searchParams.delete('score');
	url.searchParams.set('char', character.characterName);
	url.searchParams.set('region', character.region);
	url.searchParams.set('realm', character.realm);
	url.hash = '';
	return url.href;
}
