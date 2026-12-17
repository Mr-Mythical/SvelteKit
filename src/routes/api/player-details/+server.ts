import type { RequestHandler } from './$types';
import type { Player } from '$lib/types/apiTypes';
import { apiError } from '$lib/server/apiResponses';
import {
	executeWclQuery,
	isMissingReport,
	isReportCode,
	keptWclAnswer,
	answerAndKeep,
	logWclError,
	wclCacheKey,
	WclQueryError,
	wclErrorToResponse
} from '$lib/server/wclGraphQL';
import { handleApiError } from '$lib/server/logger';
import { parseJsonBody } from '$lib/server/requestBody';
import { isBotUserAgent } from '$lib/bots';

const QUERY = `
	query GetPlayerDetails($code: String!, $fightID: Int!) {
		reportData {
			report(code: $code) {
				playerDetails(fightIDs: [$fightID])
			}
		}
	}
`;

/**
 * Warcraft Logs answers a null report for one it will not show, and the
 * playerDetails blob can lack any level, so every level is read as optional.
 */
interface PlayerDetailsData {
	reportData: {
		report: {
			playerDetails: { data?: { playerDetails?: { healers?: Player[] } } } | null;
		} | null;
	} | null;
}

function parsePlayerDetailsBody(body: unknown): { code: string; fightID: number } | null {
	if (!body || typeof body !== 'object') return null;
	const { code, fightID } = body as Record<string, unknown>;
	// The same checks as the per-fight routes, so a bad value gets a 400 here
	// instead of a 502 from Warcraft Logs, and never lands in a cache key.
	if (!isReportCode(code)) return null;
	if (typeof fightID !== 'number' || !Number.isInteger(fightID) || fightID < 0) return null;
	return { code, fightID };
}

export const POST: RequestHandler = async ({ request, platform }) => {
	// Crawlers that run scripts would otherwise spend the site's Warcraft Logs points.
	if (isBotUserAgent(request.headers.get('user-agent'))) {
		return apiError('Not available to crawlers', 403);
	}
	const body = await parseJsonBody(request, parsePlayerDetailsBody, {
		invalidMessage: 'Invalid or missing report code and/or fight ID.'
	});
	if (body instanceof Response) return body;
	const { code, fightID } = body;

	// A fight's players never change, so the same fight asked for again costs no query.
	const key = wclCacheKey(request, ['api/player-details', code, fightID]);
	const kept = await keptWclAnswer(platform, key);
	if (kept) return kept;

	try {
		const data = await executeWclQuery<PlayerDetailsData>(QUERY, { code, fightID });
		const healerData = data.reportData?.report?.playerDetails?.data?.playerDetails?.healers ?? [];
		return answerAndKeep(platform, key, { healerData });
	} catch (error) {
		if (error instanceof WclQueryError) {
			// A mistyped or private code is the visitor's mistake, not an outage.
			if (!isMissingReport(error)) logWclError('api/player-details', error);
			return wclErrorToResponse(error, 'Failed to fetch healing data from API.');
		}
		return handleApiError('api/player-details', error);
	}
};
