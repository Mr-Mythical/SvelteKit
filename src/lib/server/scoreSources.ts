/**
 * Mythic+ score lookups (Battle.net's Mythic+ profile) and the fetch helpers
 * shared by the Battle.net and Raider.IO clients.
 *
 * Each source owns its request shaping (headers, timeout) and reports
 * per-attempt debug info; `resolveScore` walks a list of them.
 */
import { getOrRefreshBlizzardAccessToken } from '$lib/auth/blizzardTokenCache';
import type { TokenGetter } from '$lib/auth/tokenCacheBase';
import { realmSlug } from '$lib/realm';

export type ScoreSourceName = 'blizzard';

export interface ScoreResult {
	score: number | null;
	source: ScoreSourceName | null;
}

export interface ScoreAttempt {
	realm: string;
	name: string;
	status: number | null;
}

export interface ScoreLookup {
	result: ScoreResult | null;
	attempts: ScoreAttempt[];
}

export interface ScoreLookupOptions {
	/**
	 * Retries after a 429 or 503 (default 2). A caller that counts its
	 * subrequests passes 0 so each lookup costs exactly one.
	 */
	maxRetries?: number;
}

export interface ScoreSource {
	readonly name: ScoreSourceName;
	lookup(
		region: string,
		realm: string,
		name: string,
		options?: ScoreLookupOptions
	): Promise<ScoreLookup>;
}

const DEFAULT_TIMEOUT_MS = 7000;
const DEFAULT_MAX_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 400;
/**
 * The longest a retry waits. These helpers run while a visitor waits for a
 * page, so a 429 that asks for a longer pause is handed back at once and the
 * caller shows its fallback instead of stalling.
 */
export const MAX_RETRY_WAIT_MS = 2000;

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(retryAfterHeader: string | null): number | null {
	if (!retryAfterHeader) return null;
	const seconds = Number(retryAfterHeader);
	if (Number.isFinite(seconds) && seconds >= 0) {
		return Math.round(seconds * 1000);
	}
	const dateMs = Date.parse(retryAfterHeader);
	if (Number.isNaN(dateMs)) return null;
	const delta = dateMs - Date.now();
	return delta > 0 ? delta : 0;
}

/** Drops a body nobody will read, so its connection is freed straight away. */
export async function discardBody(response: Response): Promise<void> {
	await response.body?.cancel().catch(() => {});
}

/** True for the error a fetch rejects with when its timer aborts it. */
function isTimeout(error: unknown): boolean {
	const name = (error as { name?: unknown } | null)?.name;
	return name === 'AbortError' || name === 'TimeoutError';
}

/**
 * Fetch with an AbortController-based timeout that covers the body as well
 * as the headers: fetch() resolves once the headers arrive, and a server
 * that then stalls part way through the body would otherwise hang the
 * caller's `response.json()` with no limit. The timer is cleared once the
 * body has been read to the end. If the caller drops the body or it fails,
 * the timer simply fires later and aborts a request that is already over.
 */
export async function fetchWithTimeout(
	input: string,
	init: RequestInit | undefined,
	timeoutMs: number = DEFAULT_TIMEOUT_MS
): Promise<Response> {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), timeoutMs);
	let response: Response;
	try {
		response = await fetch(input, { ...init, signal: controller.signal });
	} catch (error) {
		clearTimeout(timeout);
		throw error;
	}
	if (!response.body) {
		clearTimeout(timeout);
		return response;
	}
	// Pass the body through untouched; flush runs once it has all been read.
	const body = response.body.pipeThrough(
		new TransformStream<Uint8Array, Uint8Array>({ flush: () => clearTimeout(timeout) })
	);
	return new Response(body, {
		status: response.status,
		statusText: response.statusText,
		headers: response.headers
	});
}

/**
 * fetchWithTimeout with retries for 429, 503 and quick network errors. A
 * timeout is not retried: an upstream that hangs once usually hangs again,
 * and each retry would cost the visitor another full timeout and the
 * request another subrequest.
 */
export async function fetchWithRateLimit(
	input: string,
	init: RequestInit | undefined,
	options: { timeoutMs?: number; maxRetries?: number } = {}
): Promise<Response> {
	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;

	let lastError: unknown;
	for (let attempt = 0; attempt <= maxRetries; attempt++) {
		let response: Response;
		try {
			response = await fetchWithTimeout(input, init, timeoutMs);
		} catch (error) {
			lastError = error;
			if (attempt === maxRetries || isTimeout(error)) throw error;
			await sleep(RETRY_BASE_DELAY_MS * Math.pow(2, attempt));
			continue;
		}
		if (response.status !== 429 && response.status !== 503) return response;
		if (attempt === maxRetries) return response;
		const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));
		// Asked to wait longer than a page can: give the caller the answer now.
		if (retryAfterMs !== null && retryAfterMs > MAX_RETRY_WAIT_MS) return response;
		await discardBody(response);
		const backoffMs = RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
		await sleep(Math.min(Math.max(retryAfterMs ?? 0, backoffMs), MAX_RETRY_WAIT_MS));
	}

	throw (lastError ?? new Error('fetchWithRateLimit failed unexpectedly')) as Error;
}

/**
 * Sends a request with an app token (client credentials) and, when the
 * provider answers 401, gets a new token and sends it once more. A token can
 * be revoked or rotated before its local expiry; without this every request
 * on the isolate would keep failing until that expiry.
 *
 * If another request already replaced the token, its new one is used rather
 * than dropping it again, so parallel 401s share one token refresh. The cost
 * of a 401 is at most two more subrequests: the token and the retry.
 */
export async function withAppTokenRetry(
	getToken: TokenGetter,
	send: (token: string) => Promise<Response>
): Promise<Response> {
	const token = await getToken();
	const response = await send(token);
	if (response.status !== 401) return response;
	await discardBody(response);
	let fresh = await getToken();
	if (fresh === token) {
		getToken.invalidate();
		fresh = await getToken();
	}
	return send(fresh);
}

type BlizzardMythicKeystoneProfile = {
	current_mythic_rating?: { rating?: number };
};

function roundTenths(rating: number): number {
	return Math.round(rating * 10) / 10;
}

export const blizzardScoreSource: ScoreSource = {
	name: 'blizzard',
	async lookup(region, realm, name, options = {}) {
		const attempts: ScoreAttempt[] = [];
		try {
			// Display names ("Tarren Mill", "Mal'Ganis") work too: Battle.net wants the slug.
			const slug = realmSlug(realm);
			const url =
				`https://${region}.api.blizzard.com/profile/wow/character/` +
				`${encodeURIComponent(slug)}/${encodeURIComponent(name.trim().toLowerCase())}` +
				`/mythic-keystone-profile?namespace=profile-${region}&locale=en_US`;
			const response = await withAppTokenRetry(getOrRefreshBlizzardAccessToken, (token) =>
				fetchWithRateLimit(
					url,
					{
						headers: {
							Authorization: `Bearer ${token}`,
							'Battlenet-Namespace': `profile-${region}`
						}
					},
					options.maxRetries === undefined ? {} : { maxRetries: options.maxRetries }
				)
			);
			attempts.push({ realm, name, status: response.status });
			if (!response.ok) {
				await discardBody(response);
				return { result: null, attempts };
			}
			const data = (await response.json()) as BlizzardMythicKeystoneProfile;
			const rating = data?.current_mythic_rating?.rating;
			if (typeof rating !== 'number') return { result: null, attempts };
			return {
				result: { score: roundTenths(rating), source: 'blizzard' },
				attempts
			};
		} catch {
			attempts.push({ realm, name, status: null });
			return { result: null, attempts };
		}
	}
};

/**
 * Try each source in order and return the first non-null result. The full
 * per-source attempt log is always returned for debug surfaces.
 */
export async function resolveScore(
	sources: readonly ScoreSource[],
	region: string,
	realm: string,
	name: string
): Promise<{
	result: ScoreResult;
	attemptsBySource: Record<ScoreSourceName, ScoreAttempt[]>;
}> {
	const attemptsBySource: Record<ScoreSourceName, ScoreAttempt[]> = { blizzard: [] };

	for (const source of sources) {
		const lookup = await source.lookup(region, realm, name);
		attemptsBySource[source.name] = lookup.attempts;
		if (lookup.result) {
			return { result: lookup.result, attemptsBySource };
		}
	}

	return {
		result: { score: null, source: null },
		attemptsBySource
	};
}
