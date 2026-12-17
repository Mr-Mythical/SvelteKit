import { getOrRefreshAccessToken } from '$lib/auth/tokenCache';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { logServerError, logServerWarn } from '$lib/server/logger';
import { parseJsonBody } from '$lib/server/requestBody';
import { fetchWithTimeout, withAppTokenRetry } from '$lib/server/scoreSources';
import { isBotUserAgent } from '$lib/bots';
import { keptResponse } from '$lib/server/edgeCache';

export const WCL_GRAPHQL_URL = 'https://www.warcraftlogs.com/api/v2/client';
/** How long a Warcraft Logs query may take, body included. */
const WCL_TIMEOUT_MS = 10_000;

export class WclQueryError extends Error {
	constructor(
		message: string,
		public readonly kind: 'http' | 'graphql',
		public readonly detail?: unknown,
		public readonly status?: number,
		public readonly retryAfter?: string | null
	) {
		super(message);
		this.name = 'WclQueryError';
	}
}

/**
 * Run a GraphQL query against the Warcraft Logs v2 API using the cached
 * client-credentials token. Throws {@link WclQueryError} on transport or
 * GraphQL-level failures so route handlers can map to a single error shape.
 */
export async function executeWclQuery<T>(
	query: string,
	variables: Record<string, unknown>
): Promise<T> {
	const payload = JSON.stringify({ query, variables });
	// A 401 (revoked or rotated app token) gets a new token and one more try.
	const response = await asTransportError(() =>
		withAppTokenRetry(getOrRefreshAccessToken, (accessToken) =>
			fetchWithTimeout(
				WCL_GRAPHQL_URL,
				{
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						Authorization: `Bearer ${accessToken}`
					},
					body: payload
				},
				WCL_TIMEOUT_MS
			)
		)
	);

	if (!response.ok) {
		await response.body?.cancel().catch(() => {});
		throw new WclQueryError(
			`WCL HTTP ${response.status}`,
			'http',
			response.statusText,
			response.status,
			response.headers.get('retry-after')
		);
	}

	const body = await asTransportError(
		() => response.json() as Promise<{ data?: T; errors?: unknown }>
	);

	if (body.errors) {
		throw new WclQueryError('WCL returned GraphQL errors', 'graphql', body.errors);
	}

	if (body.data === undefined) {
		throw new WclQueryError('WCL response missing data', 'graphql');
	}

	return body.data;
}

/**
 * Run one step of a Warcraft Logs request and turn a rejection that is not
 * already a {@link WclQueryError} (a timeout, a dropped connection, a body
 * that is not JSON) into one, so routes answer it as an upstream failure
 * (502) rather than as a bug in this site (500).
 */
async function asTransportError<R>(step: () => Promise<R>): Promise<R> {
	try {
		return await step();
	} catch (error) {
		if (error instanceof WclQueryError) throw error;
		const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
		throw new WclQueryError('WCL request failed', 'http', reason);
	}
}

/** Warcraft Logs report codes are short and alphanumeric (16 characters today). */
const REPORT_CODE = /^[A-Za-z0-9]{1,32}$/;

/** True for a string shaped like a Warcraft Logs report code. */
export function isReportCode(value: unknown): value is string {
	return typeof value === 'string' && REPORT_CODE.test(value);
}

export interface FightRequestBody {
	fightID: number;
	code: string;
	startTime: number;
	endTime: number;
}

function isTime(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * Validate the body shape used by every per-fight WCL endpoint
 * (cast/damage/healing/death/boss events). Returns the typed body or `null`
 * when validation fails so callers can return a 400 with a unified message,
 * rather than passing a bad value on to Warcraft Logs and answering 502.
 */
export function parseFightRequestBody(body: unknown): FightRequestBody | null {
	if (!body || typeof body !== 'object') return null;
	const { fightID, code, startTime, endTime } = body as Record<string, unknown>;
	if (
		typeof fightID !== 'number' ||
		!Number.isInteger(fightID) ||
		fightID < 0 ||
		!isReportCode(code) ||
		!isTime(startTime) ||
		!isTime(endTime) ||
		endTime < startTime
	) {
		return null;
	}
	return { fightID, code, startTime, endTime };
}

/**
 * How long one fight's data is kept in Cloudflare's cache. A fight that is
 * in the fight list has ended, so its events no longer change; the limit is
 * there so a report its owner makes private stops being served soon after.
 */
export const FIGHT_CACHE_S = 300;

/**
 * The cache key for one route's answer about one fight. The cache keys by
 * URL, so it is an address of this site that no page or route answers.
 */
export function wclCacheKey(request: Request, parts: (string | number)[]): string {
	const path = parts.map((part) => encodeURIComponent(String(part))).join('/');
	return `${new URL(request.url).origin}/api/wcl-cache/${path}`;
}

/** The answer kept under `key`, without the cache's own lifetime, which is not for the browser. */
export async function keptWclAnswer(
	platform: App.Platform | undefined,
	key: string
): Promise<Response | undefined> {
	const kept = await keptResponse(platform?.caches?.default, key);
	kept?.headers.delete('cache-control');
	return kept;
}

/**
 * Answer `result` as JSON, and keep a copy under `key` for
 * {@link FIGHT_CACHE_S} seconds when there is a cache. The body is written
 * once and shared, so keeping it costs no second stringify.
 */
export function answerAndKeep(
	platform: App.Platform | undefined,
	key: string,
	result: unknown
): Response {
	const cache = platform?.caches?.default;
	if (!cache) return apiOk(result);
	const text = JSON.stringify(result);
	const copy = new Response(text, {
		headers: {
			'content-type': 'application/json',
			'cache-control': `public, max-age=${FIGHT_CACHE_S}`
		}
	});
	platform?.ctx?.waitUntil(cache.put(key, copy).catch(() => undefined));
	return new Response(text, { headers: { 'content-type': 'application/json' } });
}

/**
 * Handle a per-fight WCL POST endpoint end-to-end: parse + validate the body,
 * run the GraphQL query with `extraVariables` merged in, transform the result,
 * and translate any failure into the standard `{error}` JSON shape.
 *
 * Centralises what every event/graph handler had inlined: 403 for crawlers
 * and scripts (they would spend the site's Warcraft Logs points), 400 on bad
 * body, 404 for a missing or private report, 502 on WCL transport/GraphQL
 * error, 500 on anything else.
 *
 * With `platform`, a good answer is kept in Cloudflare's cache for
 * {@link FIGHT_CACHE_S} seconds, keyed by route, report, fight and time
 * range, so a shared log opened by many people costs one query, not one per
 * visitor. Errors are never kept.
 */
export async function handleWclFightRequest<TData, TBody>(
	request: Request,
	options: {
		query: string;
		operation: string;
		fetchErrorMessage: string;
		transform: (data: TData, body: FightRequestBody) => TBody | Promise<TBody>;
		extraVariables?: (body: FightRequestBody) => Record<string, unknown>;
		platform?: App.Platform;
	}
): Promise<Response> {
	if (isBotUserAgent(request.headers.get('user-agent'))) {
		return apiError('Not available to crawlers', 403);
	}
	const body = await parseJsonBody(request, parseFightRequestBody, {
		invalidMessage: 'Invalid or missing fight ID and/or report code.'
	});
	if (body instanceof Response) return body;

	const { code, fightID, startTime, endTime } = body;
	const key = wclCacheKey(request, [options.operation, code, fightID, startTime, endTime]);
	const kept = await keptWclAnswer(options.platform, key);
	if (kept) return kept;

	try {
		const variables = {
			code: body.code,
			fightID: body.fightID,
			start: body.startTime,
			end: body.endTime,
			...(options.extraVariables?.(body) ?? {})
		};
		const data = await executeWclQuery<TData>(options.query, variables);
		const result = await options.transform(data, body);
		return answerAndKeep(options.platform, key, result);
	} catch (error) {
		if (error instanceof WclQueryError) {
			// A mistyped or private code is the visitor's mistake, not an outage.
			if (!isMissingReport(error)) logWclError(options.operation, error);
			return wclErrorToResponse(error, options.fetchErrorMessage);
		}
		logServerError(options.operation, 'request failed', error);
		return apiError('Internal Server Error.');
	}
}

/**
 * Log a Warcraft Logs failure (bad credentials, an outage, a GraphQL error
 * such as a private report) so it leaves a trace. A 429 is only a warning
 * without detail: it is expected when the hourly points run out.
 */
export function logWclError(operation: string, error: WclQueryError): void {
	if (error.status === 429) {
		logServerWarn(operation, 'Warcraft Logs rate limit reached');
		return;
	}
	logServerWarn(operation, error.message, { status: error.status, detail: error.detail });
}

/** The answer for a report Warcraft Logs refuses to show. */
export const REPORT_NOT_FOUND = 'Report not found or private.';

/** True when Warcraft Logs refused the code itself: no such report, or a private one. */
export function isMissingReport(error: WclQueryError): boolean {
	if (error.kind !== 'graphql' || !Array.isArray(error.detail)) return false;
	return error.detail.some((entry) => {
		const message = (entry as { message?: unknown } | null)?.message;
		return typeof message === 'string' && /does not exist|private|permission/i.test(message);
	});
}

/**
 * Map a {@link WclQueryError} to a SvelteKit response, surfacing upstream
 * 429s (and their `Retry-After`) so clients can back off instead of seeing
 * a generic 502 when WCL's per-hour points budget is exhausted. A report
 * that does not exist or is private answers 404: the code is the client's
 * mistake, not an upstream failure.
 */
export function wclErrorToResponse(error: WclQueryError, fallbackMessage: string): Response {
	if (isMissingReport(error)) return apiError(REPORT_NOT_FOUND, 404);
	if (error.kind === 'http' && error.status === 429) {
		const headers: Record<string, string> = {};
		if (error.retryAfter) headers['retry-after'] = error.retryAfter;
		const message = 'Warcraft Logs API rate limit reached. Please wait a moment and try again.';
		return new Response(JSON.stringify({ error: message }), {
			status: 429,
			headers: { 'content-type': 'application/json', ...headers }
		});
	}
	return apiError(fallbackMessage, 502);
}
