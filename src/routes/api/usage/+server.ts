import type { RequestHandler } from './$types';
import { apiError } from '$lib/server/apiResponses';
import { handleApiError } from '$lib/server/logger';
import { parseJsonBody } from '$lib/server/requestBody';
import { parseUsageBatch } from '$lib/analytics/events';
import { recordUsageEvents } from '$lib/db/analytics';

/**
 * POST /api/usage
 *
 * Receives a batch of anonymous usage events from `$lib/analytics/client` and
 * adds them to the daily counters. Stores no visitor identifiers.
 */
export const POST: RequestHandler = async ({ request, url }) => {
	const origin = request.headers.get('origin');
	if (origin && origin !== url.origin) {
		return apiError('Forbidden', 403);
	}

	const parsed = await parseJsonBody(request, parseUsageBatch);
	if (parsed instanceof Response) return parsed;

	try {
		await recordUsageEvents(parsed);
		return new Response(null, { status: 204 });
	} catch (error) {
		return handleApiError('api/usage', error, 'Failed to record usage');
	}
};
