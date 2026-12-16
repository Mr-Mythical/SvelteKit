import type { RequestHandler } from './$types';
import type { FightsAndReportInfoResponse } from '$lib/types/apiTypes';
import { apiError, apiOk } from '$lib/server/apiResponses';
import {
	executeWclQuery,
	logWclError,
	WclQueryError,
	wclErrorToResponse
} from '$lib/server/wclGraphQL';
import { handleApiError } from '$lib/server/logger';
import { parseJsonBody } from '$lib/server/requestBody';
import { keptResponse } from '$lib/server/edgeCache';
import { isBotUserAgent } from '$lib/bots';

const QUERY = `
	query FightsAndReportInfo($code: String!) {
		reportData {
			report(code: $code) {
				title
				owner {
					name
				}
				guild {
					name
				}
				fights {
					id
					name
					startTime
					endTime
					encounterID
					kill
					bossPercentage
					difficulty
				}
			}
		}
	}
`;

interface FightsData {
	reportData: { report: FightsAndReportInfoResponse | null } | null;
}

/** Warcraft Logs report codes are short and alphanumeric (16 characters today). */
const REPORT_CODE = /^[A-Za-z0-9]{1,32}$/;

/**
 * How long a report's fight list is kept in Cloudflare's cache. A report
 * that is still being live-logged gains fights, so this stays short; it is
 * there so the same report asked for again and again costs one query.
 */
const FIGHTS_CACHE_S = 60;

const NOT_FOUND = 'Report not found or private.';

function parseFightsBody(body: unknown): { code: string } | null {
	if (!body || typeof body !== 'object') return null;
	const code = (body as Record<string, unknown>).code;
	return typeof code === 'string' && REPORT_CODE.test(code) ? { code } : null;
}

/** True when Warcraft Logs refused the code itself: no such report, or a private one. */
function isMissingReport(error: WclQueryError): boolean {
	if (error.kind !== 'graphql' || !Array.isArray(error.detail)) return false;
	return error.detail.some((entry) => {
		const message = (entry as { message?: unknown } | null)?.message;
		return typeof message === 'string' && /does not exist|private|permission/i.test(message);
	});
}

/** The cache key for a report: an address of this site, since the cache keys by URL. */
function cacheKey(request: Request, code: string): string {
	return `${new URL(request.url).origin}/api/fights/cache/${code}`;
}

/**
 * POST /api/fights  { code }
 *
 * A Warcraft Logs report's title, owner, guild and fights.
 * - 400 for a missing or malformed report code.
 * - 403 for crawlers and scripts, which would spend the site's WCL points.
 * - 404 when the report does not exist or is private.
 * - 429 / 502 when Warcraft Logs is rate limited or fails.
 */
export const POST: RequestHandler = async ({ request, platform }) => {
	if (isBotUserAgent(request.headers.get('user-agent'))) {
		return apiError('Not available to crawlers', 403);
	}
	const body = await parseJsonBody(request, parseFightsBody, {
		invalidMessage: 'Invalid or missing report code.'
	});
	if (body instanceof Response) return body;
	const { code } = body;

	const cache = platform?.caches?.default;
	const key = cacheKey(request, code);
	const kept = await keptResponse(cache, key);
	if (kept) {
		// The cache's own lifetime is not for the browser.
		kept.headers.delete('cache-control');
		return kept;
	}

	try {
		const data = await executeWclQuery<FightsData>(QUERY, { code });
		const reportData = data.reportData?.report;
		if (!reportData) {
			// A mistyped code is the visitor's mistake, not a server fault.
			return apiError(NOT_FOUND, 404);
		}
		const result = {
			title: reportData.title || 'Untitled Report',
			owner: reportData.owner || null,
			guild: reportData.guild || null,
			fights: reportData.fights || []
		};
		if (cache) {
			const copy = new Response(JSON.stringify(result), {
				headers: {
					'content-type': 'application/json',
					'cache-control': `public, max-age=${FIGHTS_CACHE_S}`
				}
			});
			const put = cache.put(key, copy).catch(() => undefined);
			platform?.context?.waitUntil(put);
		}
		return apiOk(result);
	} catch (error) {
		if (error instanceof WclQueryError) {
			if (isMissingReport(error)) return apiError(NOT_FOUND, 404);
			logWclError('api/fights', error);
			return wclErrorToResponse(error, 'Failed to fetch fights from API.');
		}
		return handleApiError('api/fights', error);
	}
};
