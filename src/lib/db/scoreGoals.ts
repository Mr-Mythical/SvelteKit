import { and, asc, eq, inArray, lte, or, sql } from 'drizzle-orm';
import { getUserDb } from './userDb';
import { characterScoreWeeks, scoreGoals, scoreGoalWeeks } from './userSchema';
import { dbOperation, rowsOf } from './_helpers';
import { weekStartFor } from '$lib/calculations/goalPlan';
import { realmSlug } from '$lib/realm';

export const MAX_GOALS_PER_USER = 20;

export interface ScoreGoal {
	id: number;
	region: string;
	realm: string;
	characterName: string;
	className: string | null;
	targetScore: number;
	startScore: number;
	currentScore: number;
	lastCheckedAt: string;
	achievedAt: string | null;
	createdAt: string;
	/** Progress in the current Mythic+ week, or null before the first check of the week. */
	week: { gain: number; since: string } | null;
	/** Past weeks with a recorded check, newest first. */
	history: GoalWeekHistory[];
}

export interface GoalWeekHistory {
	weekStart: string;
	startScore: number;
	endScore: number;
	gain: number;
}

const MAX_HISTORY_WEEKS = 12;
/**
 * First key of the lock that lets one goal save of an account run at a time
 * (the second is the account); any number no other two-key lock uses.
 */
const GOAL_SAVE_LOCK = 1;

type GoalRow = typeof scoreGoals.$inferSelect;
type WeekRow = Pick<
	typeof scoreGoalWeeks.$inferSelect,
	'weekStart' | 'baselineScore' | 'baselineAt' | 'endScore'
>;

/** The goal's character as weekly score rows are keyed: lowercase realm slug and name. */
export function goalCharacter(row: Pick<GoalRow, 'region' | 'realm' | 'characterName'>) {
	return {
		region: row.region.toLowerCase(),
		realm: realmSlug(row.realm),
		name: row.characterName.trim().toLowerCase()
	};
}

/**
 * A goal's weeks: the character's weekly score rows (worked out from its runs,
 * shared by every page that checks it), and the goal's own rows for weeks
 * recorded before those existed. The character's row wins a week both have.
 */
export function mergeWeeks(characterWeeks: WeekRow[], goalWeeks: WeekRow[]): WeekRow[] {
	const byWeek = new Map(goalWeeks.map((w) => [w.weekStart.getTime(), w]));
	for (const w of characterWeeks) byWeek.set(w.weekStart.getTime(), w);
	return [...byWeek.values()];
}

function round1(n: number): number {
	return Math.round(n * 10) / 10;
}

function toGoal(row: GoalRow, week: WeekRow | undefined, weeks: WeekRow[]): ScoreGoal {
	return {
		id: row.id,
		region: row.region,
		realm: row.realm,
		characterName: row.characterName,
		className: row.className,
		targetScore: row.targetScore,
		startScore: round1(row.startScore),
		currentScore: round1(row.currentScore),
		lastCheckedAt: row.lastCheckedAt.toISOString(),
		achievedAt: row.achievedAt?.toISOString() ?? null,
		createdAt: row.createdAt.toISOString(),
		week: week
			? {
					gain: round1(week.endScore - week.baselineScore),
					since: week.baselineAt.toISOString()
				}
			: null,
		history: weeks
			.slice()
			.sort((a, b) => b.weekStart.getTime() - a.weekStart.getTime())
			.slice(0, MAX_HISTORY_WEEKS)
			.map((w) => ({
				weekStart: w.weekStart.toISOString(),
				startScore: round1(w.baselineScore),
				endScore: round1(w.endScore),
				gain: round1(w.endScore - w.baselineScore)
			}))
	};
}

/** Raw goal rows for a user, oldest first. */
export function getScoreGoalRows(userId: string): Promise<GoalRow[]> {
	return dbOperation('getScoreGoalRows', () =>
		getUserDb()
			.select()
			.from(scoreGoals)
			.where(eq(scoreGoals.userId, userId))
			.orderBy(asc(scoreGoals.createdAt), asc(scoreGoals.id))
	);
}

/**
 * Goals for a user with this week's progress attached.
 *
 * Only the newest MAX_HISTORY_WEEKS rows of each goal and of each character
 * are read: a goal shows no more than that, and the rows of every week since
 * a goal was set grow by one a week.
 */
export function listScoreGoals(userId: string, now: Date = new Date()): Promise<ScoreGoal[]> {
	return dbOperation('listScoreGoals', async () => {
		const db = getUserDb();
		const rows = await db
			.select()
			.from(scoreGoals)
			.where(eq(scoreGoals.userId, userId))
			.orderBy(asc(scoreGoals.createdAt), asc(scoreGoals.id));
		if (rows.length === 0) return [];

		// The newest of the two kinds of rows together are among the newest of
		// each kind, so reading each kind's newest leaves the history unchanged.
		const g = scoreGoalWeeks;
		const newestGoalWeeks = db
			.select({
				goalId: g.goalId,
				weekStart: g.weekStart,
				baselineScore: g.baselineScore,
				baselineAt: g.baselineAt,
				endScore: g.endScore,
				n: sql<number>`row_number() over (partition by ${g.goalId} order by ${g.weekStart} desc)`.as(
					'n'
				)
			})
			.from(g)
			.where(
				inArray(
					g.goalId,
					rows.map((r) => r.id)
				)
			)
			.as('newest_goal_weeks');
		const weeks = await db
			.select({
				goalId: newestGoalWeeks.goalId,
				weekStart: newestGoalWeeks.weekStart,
				baselineScore: newestGoalWeeks.baselineScore,
				baselineAt: newestGoalWeeks.baselineAt,
				endScore: newestGoalWeeks.endScore
			})
			.from(newestGoalWeeks)
			.where(lte(newestGoalWeeks.n, MAX_HISTORY_WEEKS));

		const w = characterScoreWeeks;
		const newestCharacterWeeks = db
			.select({
				region: w.region,
				realm: w.realm,
				name: w.name,
				weekStart: w.weekStart,
				baselineScore: w.baselineScore,
				baselineAt: w.baselineAt,
				endScore: w.endScore,
				n: sql<number>`row_number() over (partition by ${w.region}, ${w.realm}, ${w.name} order by ${w.weekStart} desc)`.as(
					'n'
				)
			})
			.from(w)
			.where(
				or(
					...rows.map((row) => {
						const c = goalCharacter(row);
						return and(eq(w.region, c.region), eq(w.realm, c.realm), eq(w.name, c.name));
					})
				)
			)
			.as('newest_character_weeks');
		const characterWeeks = await db
			.select({
				region: newestCharacterWeeks.region,
				realm: newestCharacterWeeks.realm,
				name: newestCharacterWeeks.name,
				weekStart: newestCharacterWeeks.weekStart,
				baselineScore: newestCharacterWeeks.baselineScore,
				baselineAt: newestCharacterWeeks.baselineAt,
				endScore: newestCharacterWeeks.endScore
			})
			.from(newestCharacterWeeks)
			.where(lte(newestCharacterWeeks.n, MAX_HISTORY_WEEKS));

		return rows.map((row) => {
			const start = weekStartFor(row.region, now).getTime();
			const c = goalCharacter(row);
			const goalWeeks = mergeWeeks(
				characterWeeks.filter(
					(x) => x.region === c.region && x.realm === c.realm && x.name === c.name
				),
				weeks.filter((x) => x.goalId === row.id)
			);
			const week = goalWeeks.find((x) => x.weekStart.getTime() === start);
			return toGoal(row, week, goalWeeks);
		});
	});
}

export interface ScoreGoalInput {
	region: string;
	realm: string;
	characterName: string;
	className: string | null;
	targetScore: number;
	currentScore: number;
}

export type SaveGoalResult = 'saved' | 'limit-reached';

/**
 * Create a goal, or change the target of an existing goal for the same
 * character. A new goal counts against MAX_GOALS_PER_USER; changing one never
 * does. Saves of one account run one at a time, so two at once cannot both
 * find room for the last goal. A goal that stays reached, at the same or a
 * lower target, keeps the date it was first reached; a raised target that is
 * already met is dated by this save.
 */
export function saveScoreGoal(userId: string, input: ScoreGoalInput): Promise<SaveGoalResult> {
	return dbOperation('saveScoreGoal', () =>
		getUserDb().transaction(async (tx) => {
			const now = new Date();
			const achievedAt = input.currentScore >= input.targetScore ? now : null;

			await tx.execute(
				sql`select pg_advisory_xact_lock(${GOAL_SAVE_LOCK}::int, hashtext(${userId}))`
			);
			// The match is the same equality as the upsert's conflict target.
			const [goals] = rowsOf<{ n: number; has_match: boolean | null }>(
				await tx.execute(sql`
					select count(*)::int as n,
						bool_or(${scoreGoals.region} = ${input.region}
							and ${scoreGoals.realm} = ${input.realm}
							and ${scoreGoals.characterName} = ${input.characterName}) as has_match
					from ${scoreGoals}
					where ${scoreGoals.userId} = ${userId}
				`)
			);
			if (!goals?.has_match && Number(goals?.n ?? 0) >= MAX_GOALS_PER_USER) return 'limit-reached';

			await tx
				.insert(scoreGoals)
				.values({
					userId,
					region: input.region,
					realm: input.realm,
					characterName: input.characterName,
					className: input.className,
					targetScore: input.targetScore,
					startScore: input.currentScore,
					currentScore: input.currentScore,
					lastCheckedAt: now,
					achievedAt
				})
				.onConflictDoUpdate({
					target: [
						scoreGoals.userId,
						scoreGoals.region,
						scoreGoals.realm,
						scoreGoals.characterName
					],
					set: {
						targetScore: input.targetScore,
						currentScore: input.currentScore,
						className: sql`coalesce(excluded.class_name, ${scoreGoals.className})`,
						lastCheckedAt: now,
						// Here score_goals.target_score is the stored row's old target. A
						// raised target was not met on the old date, so it takes today's.
						achievedAt: achievedAt
							? sql`case when ${scoreGoals.targetScore} >= excluded.target_score
								then coalesce(${scoreGoals.achievedAt}, excluded.achieved_at)
								else excluded.achieved_at end`
							: null,
						updatedAt: now
					}
				});
			return 'saved' as const;
		})
	);
}

export function deleteScoreGoal(userId: string, goalId: number): Promise<void> {
	return dbOperation('deleteScoreGoal', async () => {
		await getUserDb()
			.delete(scoreGoals)
			.where(and(eq(scoreGoals.id, goalId), eq(scoreGoals.userId, userId)));
	});
}

/**
 * Store a freshly fetched score for a goal and roll it into the current week.
 * The week's baseline is the score we held before this check, so the first
 * check after a reset fixes what "this week" is measured from.
 */
export function recordGoalScore(
	goal: Pick<GoalRow, 'id' | 'region' | 'targetScore' | 'currentScore' | 'lastCheckedAt'> & {
		achievedAt: Date | null;
	},
	score: number,
	now: Date = new Date()
): Promise<void> {
	return dbOperation('recordGoalScore', async () => {
		const db = getUserDb();
		await db
			.insert(scoreGoalWeeks)
			.values({
				goalId: goal.id,
				weekStart: weekStartFor(goal.region, now),
				baselineScore: goal.currentScore,
				baselineAt: goal.lastCheckedAt,
				endScore: score
			})
			.onConflictDoUpdate({
				target: [scoreGoalWeeks.goalId, scoreGoalWeeks.weekStart],
				set: { endScore: score }
			});

		await db
			.update(scoreGoals)
			.set({
				currentScore: score,
				lastCheckedAt: now,
				achievedAt: score >= goal.targetScore ? (goal.achievedAt ?? now) : null,
				updatedAt: now
			})
			.where(eq(scoreGoals.id, goal.id));
	});
}

/** The stored week row for a goal, if any check happened in that week. */
export function getGoalWeek(
	goalId: number,
	weekStart: Date
): Promise<{ baselineScore: number; baselineAt: Date; endScore: number } | null> {
	return dbOperation('getGoalWeek', async () => {
		const [row] = await getUserDb()
			.select()
			.from(scoreGoalWeeks)
			.where(and(eq(scoreGoalWeeks.goalId, goalId), eq(scoreGoalWeeks.weekStart, weekStart)));
		return row ?? null;
	});
}
