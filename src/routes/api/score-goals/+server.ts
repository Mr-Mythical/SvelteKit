import type { RequestHandler } from './$types';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { requireSession } from '$lib/server/requireSession';
import { handleApiError, logServerWarn } from '$lib/server/logger';
import { parseJsonBody, parseScoreGoalBody } from '$lib/server/requestBody';
import { blizzardScoreSource, resolveScore } from '$lib/server/scoreSources';
import { checkCharacter } from '$lib/server/characterRuns';
import { characterKeyFrom } from '$lib/server/characterProfile';
import {
	deleteScoreGoal,
	getScoreGoalRows,
	listScoreGoals,
	MAX_GOALS_PER_USER,
	recordGoalScore,
	saveScoreGoal
} from '$lib/db/scoreGoals';

/** Scores older than this are re-fetched when the goal list is read. */
const SCORE_STALE_MS = 10 * 60 * 1000;

/**
 * Score and colour of a character from Battle.net. The season profile is
 * stored, which also keeps the character's weekly rows; a character without
 * runs this season falls back to its Mythic+ profile.
 */
async function lookUpScore(
	region: string,
	realm: string,
	characterName: string,
	now: Date
): Promise<{ score: number | null; color: string | null }> {
	const key = characterKeyFrom(region, realm, characterName);
	const check = key ? await checkCharacter(key, { now }) : null;
	if (check?.status === 'ok') return { score: check.profile.score, color: check.profile.color };
	const { result } = await resolveScore([blizzardScoreSource], region, realm, characterName);
	return { score: result.score, color: result.color };
}

/**
 * GET /api/score-goals
 *
 * The signed-in user's goals. Stale scores are refreshed from Battle.net
 * first, which is also what records weekly progress. A failed refresh keeps
 * the stored score rather than failing the request.
 */
export const GET: RequestHandler = async ({ locals }) => {
	const auth = await requireSession(locals);
	if ('response' in auth) return auth.response;
	const userId = auth.session.user.id;

	try {
		const now = new Date();
		const rows = await getScoreGoalRows(userId);
		const stale = rows.filter((r) => now.getTime() - r.lastCheckedAt.getTime() > SCORE_STALE_MS);

		await Promise.all(
			stale.map(async (row) => {
				try {
					const result = await lookUpScore(row.region, row.realm, row.characterName, now);
					if (result.score === null) return;
					await recordGoalScore(row, result.score, result.color ?? row.scoreColor, now);
				} catch (error) {
					logServerWarn('api/score-goals', `score refresh failed for goal ${row.id}`, error);
				}
			})
		);

		return apiOk({ goals: await listScoreGoals(userId, now), maxGoals: MAX_GOALS_PER_USER });
	} catch (error) {
		return handleApiError('api/score-goals', error, 'Failed to load score goals');
	}
};

/**
 * POST /api/score-goals  { characterName, realm, region, targetScore, className? }
 *
 * Creates a goal, or updates the target when one already exists for the character.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const auth = await requireSession(locals);
	if ('response' in auth) return auth.response;
	const userId = auth.session.user.id;

	try {
		const parsed = await parseJsonBody(request, parseScoreGoalBody);
		if (parsed instanceof Response) return parsed;

		const result = await lookUpScore(parsed.region, parsed.realm, parsed.characterName, new Date());
		if (result.score === null) {
			return apiError('Could not find a Mythic+ score for that character', 422);
		}

		const outcome = await saveScoreGoal(userId, {
			...parsed,
			currentScore: result.score,
			scoreColor: result.color
		});
		if (outcome === 'limit-reached') {
			return apiError(`You can track up to ${MAX_GOALS_PER_USER} goals`, 409);
		}

		return apiOk({ goals: await listScoreGoals(userId), maxGoals: MAX_GOALS_PER_USER });
	} catch (error) {
		return handleApiError('api/score-goals', error, 'Failed to save score goal');
	}
};

/** DELETE /api/score-goals?id=123 */
export const DELETE: RequestHandler = async ({ url, locals }) => {
	const auth = await requireSession(locals);
	if ('response' in auth) return auth.response;

	const id = Number(url.searchParams.get('id'));
	if (!Number.isInteger(id) || id <= 0) return apiError('Invalid goal id', 400);

	try {
		await deleteScoreGoal(auth.session.user.id, id);
		return apiOk({ success: true });
	} catch (error) {
		return handleApiError('api/score-goals', error, 'Failed to remove score goal');
	}
};
