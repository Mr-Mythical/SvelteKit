/**
 * Storing a looked-up Mythic+ season profile: the latest score and runs in
 * known_characters, and the weekly score rows worked out from the runs (see
 * $lib/calculations/scoreWeeks). Guild lookups, character pages, score goals
 * and the Discord bot all store through here, so every check of a character
 * keeps the same weekly rows.
 */
import { and, eq, sql } from 'drizzle-orm';
import { getUserDb, type UserDb } from './userDb';
import { characterScoreWeeks, knownCharacters } from './userSchema';
import { dbOperation } from './_helpers';
import type { CharacterKey } from './characterSnapshots';
import type { BestRun } from '$lib/calculations/goalPlan';
import { weekRowsFor, type RunsCopy } from '$lib/calculations/scoreWeeks';
import type { SeasonProfile } from '$lib/server/seasonProfile';

export interface CharacterLookup {
	key: CharacterKey;
	displayName: string;
	/** Stored when given (character pages); otherwise the stored ones stay. */
	className?: string | null;
	specName?: string | null;
	/** The runs stored before this lookup, if any. */
	previous: RunsCopy | null;
	/** Null when Battle.net has no Mythic+ profile for the character this season. */
	profile: SeasonProfile | null;
}

/** The runs stored for a character, or null when it was never looked up. */
export function getStoredRuns(
	key: CharacterKey,
	db: UserDb = getUserDb()
): Promise<RunsCopy | null> {
	return dbOperation('getStoredRuns', async () => {
		const [row] = await db
			.select({ runs: knownCharacters.runs, runsAt: knownCharacters.runsAt })
			.from(knownCharacters)
			.where(
				and(
					eq(knownCharacters.region, key.region),
					eq(knownCharacters.realm, key.realm),
					eq(knownCharacters.name, key.name)
				)
			);
		return row?.runsAt
			? { runs: (row.runs as BestRun[] | null) ?? [], checkedAt: row.runsAt }
			: null;
	});
}

/**
 * Store lookups and update each character's weekly rows: this week's row
 * (its baseline is set by the week's first check), and on the first check
 * after a reset, last week's final score.
 *
 * Scores never drop within a season, so a baseline never ends up above the
 * week's latest score, and a check that knows the score from an earlier
 * time than the stored baseline replaces it. Both only matter for rows
 * written another way (by an earlier version, from Raider.IO's score).
 */
export function saveCharacterLookups(
	lookups: CharacterLookup[],
	now: Date,
	opts: { seasonStart?: Date | null; db?: UserDb } = {}
): Promise<void> {
	return dbOperation('saveCharacterLookups', async () => {
		if (lookups.length === 0) return;
		const db = opts.db ?? getUserDb();
		await db
			.insert(knownCharacters)
			.values(
				lookups.map(({ key, displayName, className, specName, profile }) => ({
					...key,
					displayName,
					className: className ?? null,
					specName: specName ?? null,
					score: profile?.score ?? null,
					scoreAt: now,
					runs: profile?.runs ?? [],
					runsAt: now,
					runsCheckedAt: now
				}))
			)
			.onConflictDoUpdate({
				target: [knownCharacters.region, knownCharacters.realm, knownCharacters.name],
				set: {
					displayName: sql`excluded.display_name`,
					className: sql`coalesce(excluded.class_name, ${knownCharacters.className})`,
					specName: sql`coalesce(excluded.spec_name, ${knownCharacters.specName})`,
					score: sql`excluded.score`,
					scoreAt: sql`excluded.score_at`,
					runs: sql`excluded.runs`,
					runsAt: sql`excluded.runs_at`,
					runsCheckedAt: sql`excluded.runs_checked_at`
				}
			});

		const weeks = lookups.flatMap(({ key, previous, profile }) =>
			profile
				? [{ key, ...weekRowsFor(key.region, now, profile, previous, opts.seasonStart ?? null) }]
				: []
		);
		if (weeks.length === 0) return;
		await db
			.insert(characterScoreWeeks)
			.values(weeks.map(({ key, thisWeek }) => ({ ...key, ...thisWeek })))
			.onConflictDoUpdate({
				target: [
					characterScoreWeeks.region,
					characterScoreWeeks.realm,
					characterScoreWeeks.name,
					characterScoreWeeks.weekStart
				],
				set: {
					baselineScore: sql`least(case when excluded.baseline_at < ${characterScoreWeeks.baselineAt} then excluded.baseline_score else ${characterScoreWeeks.baselineScore} end, excluded.end_score)`,
					baselineAt: sql`least(excluded.baseline_at, ${characterScoreWeeks.baselineAt})`,
					endScore: sql`excluded.end_score`
				}
			});

		const ends = weeks.flatMap(({ key, lastWeekEnd }) =>
			lastWeekEnd ? [{ key, ...lastWeekEnd }] : []
		);
		if (ends.length === 0) return;
		// Week starts are stored without a zone, in UTC; the cast drops the Z.
		const values = ends.map(
			({ key, weekStart, endScore }) =>
				sql`(${key.region}, ${key.realm}, ${key.name}, ${weekStart.toISOString()}::timestamp, ${endScore}::real)`
		);
		await db.execute(sql`
			update ${characterScoreWeeks} as w
			set end_score = greatest(w.end_score, v.end_score),
				baseline_score = least(w.baseline_score, greatest(w.end_score, v.end_score))
			from (values ${sql.join(values, sql`, `)}) as v(region, realm, name, week_start, end_score)
			where w.region = v.region and w.realm = v.realm and w.name = v.name
				and w.week_start = v.week_start
		`);
	});
}
