import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { getUserDb } from './userDb';
import { scoreGoals, scoreGoalWeeks } from './userSchema';
import { dbOperation } from './_helpers';
import { weekStartFor } from '$lib/calculations/goalPlan';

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
	scoreColor: string | null;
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

type GoalRow = typeof scoreGoals.$inferSelect;
type WeekRow = typeof scoreGoalWeeks.$inferSelect;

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
		scoreColor: row.scoreColor,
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

/** Goals for a user with this week's progress attached. */
export function listScoreGoals(userId: string, now: Date = new Date()): Promise<ScoreGoal[]> {
	return dbOperation('listScoreGoals', async () => {
		const db = getUserDb();
		const rows = await db
			.select()
			.from(scoreGoals)
			.where(eq(scoreGoals.userId, userId))
			.orderBy(asc(scoreGoals.createdAt), asc(scoreGoals.id));
		if (rows.length === 0) return [];

		const weeks = await db
			.select()
			.from(scoreGoalWeeks)
			.where(
				inArray(
					scoreGoalWeeks.goalId,
					rows.map((r) => r.id)
				)
			);

		return rows.map((row) => {
			const start = weekStartFor(row.region, now).getTime();
			const goalWeeks = weeks.filter((w) => w.goalId === row.id);
			const week = goalWeeks.find((w) => w.weekStart.getTime() === start);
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
	scoreColor: string | null;
}

export type SaveGoalResult = 'saved' | 'limit-reached';

/** Create a goal, or change the target of an existing goal for the same character. */
export function saveScoreGoal(userId: string, input: ScoreGoalInput): Promise<SaveGoalResult> {
	return dbOperation('saveScoreGoal', async () => {
		const db = getUserDb();
		const now = new Date();
		const achievedAt = input.currentScore >= input.targetScore ? now : null;

		const existing = await db
			.select({ id: scoreGoals.id })
			.from(scoreGoals)
			.where(eq(scoreGoals.userId, userId));

		const [match] = await db
			.select({ id: scoreGoals.id })
			.from(scoreGoals)
			.where(
				and(
					eq(scoreGoals.userId, userId),
					eq(scoreGoals.region, input.region),
					eq(scoreGoals.realm, input.realm),
					eq(scoreGoals.characterName, input.characterName)
				)
			);
		if (!match && existing.length >= MAX_GOALS_PER_USER) return 'limit-reached';

		await db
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
				scoreColor: input.scoreColor,
				lastCheckedAt: now,
				achievedAt
			})
			.onConflictDoUpdate({
				target: [scoreGoals.userId, scoreGoals.region, scoreGoals.realm, scoreGoals.characterName],
				set: {
					targetScore: input.targetScore,
					currentScore: input.currentScore,
					scoreColor: input.scoreColor,
					className: sql`coalesce(excluded.class_name, ${scoreGoals.className})`,
					lastCheckedAt: now,
					achievedAt,
					updatedAt: now
				}
			});
		return 'saved';
	});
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
	scoreColor: string | null,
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
				scoreColor,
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
