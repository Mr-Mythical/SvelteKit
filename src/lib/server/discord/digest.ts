/**
 * Builds the per-goal lines the bot shows for a linked user: refreshed score,
 * progress and the keys to time next. Shared by `/goals` and the weekly message.
 */
import { planKeysForGoal, weekStartFor } from '$lib/calculations/goalPlan';
import { getGoalWeek, getScoreGoalRows, recordGoalScore } from '$lib/db/scoreGoals';
import { fetchCharacterRuns, planTargetFor } from '$lib/server/characterRuns';
import { logServerWarn } from '$lib/server/logger';
import type { GoalLine } from './format';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export interface DigestOptions {
	/** Only goals in this region. */
	region?: string;
	/** Skip goals already reached. */
	unreachedOnly?: boolean;
	/** `last-week` at reset time, `this-week` when asked mid-week. */
	compare: 'this-week' | 'last-week';
	maxGoals?: number;
	now?: Date;
}

export async function buildGoalDigest(userId: string, options: DigestOptions): Promise<GoalLine[]> {
	const now = options.now ?? new Date();
	let rows = await getScoreGoalRows(userId);
	if (options.region) rows = rows.filter((row) => row.region === options.region);
	if (options.unreachedOnly) rows = rows.filter((row) => row.achievedAt === null);
	rows = rows.slice(0, options.maxGoals ?? 5);

	return Promise.all(
		rows.map(async (row): Promise<GoalLine> => {
			const base = {
				characterName: row.characterName,
				realm: row.realm,
				region: row.region,
				targetScore: row.targetScore,
				gainLabel: options.compare === 'last-week' ? 'last week' : 'this week'
			};

			const character = await fetchCharacterRuns(row.region, row.realm, row.characterName);
			if (!character) {
				return { ...base, score: row.currentScore, gain: null, plan: null };
			}

			let gain: number | null = null;
			try {
				await recordGoalScore(row, character.score, row.scoreColor, now);
				const thisWeek = weekStartFor(row.region, now);
				const compareWeek =
					options.compare === 'last-week' ? new Date(thisWeek.getTime() - WEEK_MS) : thisWeek;
				const week = await getGoalWeek(row.id, compareWeek);
				if (week) gain = Math.round((character.score - week.baselineScore) * 10) / 10;
			} catch (error) {
				logServerWarn('discord/digest', `failed to record score for goal ${row.id}`, error);
			}

			const plan =
				character.score >= row.targetScore
					? null
					: planKeysForGoal(
							character.runs,
							planTargetFor(character.runs, character.score, row.targetScore)
						);
			return { ...base, score: character.score, gain, plan };
		})
	);
}
