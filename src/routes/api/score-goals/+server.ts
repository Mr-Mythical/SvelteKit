import type { RequestHandler } from './$types';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { requireSession } from '$lib/server/requireSession';
import { handleApiError, logServerWarn } from '$lib/server/logger';
import { parseJsonBody, parseScoreGoalBody } from '$lib/server/requestBody';
import { blizzardScoreSource, raiderIoScoreSource, resolveScore } from '$lib/server/scoreSources';
import {
	deleteScoreGoal,
	getScoreGoalRows,
	listScoreGoals,
	MAX_GOALS_PER_USER,
	recordGoalScore,
	saveScoreGoal
} from '$lib/db/scoreGoals';

const SCORE_SOURCES = [blizzardScoreSource, raiderIoScoreSource] as const;

/** Scores older than this are re-fetched when the goal list is read. */
const SCORE_STALE_MS = 10 * 60 * 1000;

/**
 * GET /api/score-goals
 *
 * The signed-in user's goals. Stale scores are refreshed from Blizzard /
 * Raider.IO first, which is also what records weekly progress. A failed
 * refresh keeps the stored score rather than failing the request.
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
					const { result } = await resolveScore(
						SCORE_SOURCES,
						row.region,
						row.realm,
						row.characterName
					);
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

		const { result } = await resolveScore(
			SCORE_SOURCES,
			parsed.region,
			parsed.realm,
			parsed.characterName
		);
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
