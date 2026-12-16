import type { RequestHandler } from '@sveltejs/kit';
import {
	scoreFormula,
	calculateKeystoneBreakdown,
	type KeystoneBreakdown
} from '$lib/calculations/keystoneCalculations';
import { dungeonCount } from '$lib/types/dungeons';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { MAX_PLANNABLE_SCORE, parseScoreParam } from '$lib/calculations/calculatorState';

interface CalculateRunsResponse {
	targetScore: number;
	totalScore: number;
	breakdown: KeystoneBreakdown[];
}

const INVALID_SCORE = `Invalid score parameter. Must be a whole number from 1 to ${MAX_PLANNABLE_SCORE}.`;

/**
 * GET /api/calculate-runs?score=2500
 *
 * Public API (the rating calculator's FAQ points to it): the keystone levels
 * that reach a target score. `score` is read like every other `?score=` on
 * the site (parseScoreParam): digits only, from 1 to the highest score the
 * planner can lay out, so "12abc" or "1e15" is refused rather than read as
 * 12 or 1, and a target past the top gets a 400 instead of an empty plan.
 */
export const GET: RequestHandler = ({ url }) => {
	const scoreParam = url.searchParams.get('score');

	if (!scoreParam) {
		return apiError('Missing score parameter', 400);
	}
	const targetScore = parseScoreParam(scoreParam);
	if (targetScore === null) {
		return apiError(INVALID_SCORE, 400);
	}

	const breakdown = calculateKeystoneBreakdown(targetScore, dungeonCount);

	// Calculate actual total score from breakdown
	let totalScore = 0;
	for (const item of breakdown) {
		totalScore += scoreFormula(item.level, 1) * item.count;
	}

	return apiOk<CalculateRunsResponse>({
		targetScore,
		totalScore,
		breakdown
	});
};
