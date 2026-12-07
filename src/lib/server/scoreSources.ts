/**
 * Mythic+ score lookups (Battle.net's Mythic+ profile: score and its colour)
 * and the fetch helpers shared by the Battle.net and Raider.IO clients.
 *
 * Each source owns its request shaping (headers, timeout) and reports
 * per-attempt debug info; `resolveScore` walks a list of them.
 */
import { getOrRefreshBlizzardAccessToken } from '$lib/auth/blizzardTokenCache';
import { ratingColorHex } from './seasonProfile';

export type ScoreSourceName = 'blizzard';

export interface ScoreResult {
	score: number | null;
	color: string | null;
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

export interface ScoreSource {
	readonly name: ScoreSourceName;
	lookup(region: string, realm: string, name: string): Promise<ScoreLookup>;
}

const DEFAULT_TIMEOUT_MS = 7000;
const DEFAULT_MAX_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 400;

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

/** Fetch with an AbortController-based timeout. Always cleans up the timer. */
export async function fetchWithTimeout(
	input: string,
	init: RequestInit | undefined,
	timeoutMs: number = DEFAULT_TIMEOUT_MS
): Promise<Response> {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), timeoutMs);
	try {
		return await fetch(input, { ...init, signal: controller.signal });
	} finally {
		clearTimeout(timeout);
	}
}

export async function fetchWithRateLimit(
	input: string,
	init: RequestInit | undefined,
	options: { timeoutMs?: number; maxRetries?: number } = {}
): Promise<Response> {
	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;

	let lastError: unknown;
	for (let attempt = 0; attempt <= maxRetries; attempt++) {
		try {
			const response = await fetchWithTimeout(input, init, timeoutMs);
			if (response.status === 429 || response.status === 503) {
				if (attempt === maxRetries) return response;
				const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));
				const backoffMs = RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
				await sleep(Math.max(retryAfterMs ?? 0, backoffMs));
				continue;
			}
			return response;
		} catch (error) {
			lastError = error;
			if (attempt === maxRetries) throw error;
			await sleep(RETRY_BASE_DELAY_MS * Math.pow(2, attempt));
		}
	}

	throw (lastError ?? new Error('fetchWithRateLimit failed unexpectedly')) as Error;
}

type BlizzardMythicKeystoneProfile = {
	current_mythic_rating?: {
		rating?: number;
		color?: { r: number; g: number; b: number; a: number };
	};
};

function roundTenths(rating: number): number {
	return Math.round(rating * 10) / 10;
}

export const blizzardScoreSource: ScoreSource = {
	name: 'blizzard',
	async lookup(region, realm, name) {
		const attempts: ScoreAttempt[] = [];
		try {
			const token = await getOrRefreshBlizzardAccessToken();
			// Display names ("Tarren Mill", "Mal'Ganis") work too: Battle.net wants the slug.
			const slug = realm.trim().toLowerCase().replace(/\s+/g, '-').replace(/'/g, '');
			const url =
				`https://${region}.api.blizzard.com/profile/wow/character/` +
				`${encodeURIComponent(slug)}/${encodeURIComponent(name.trim().toLowerCase())}` +
				`/mythic-keystone-profile?namespace=profile-${region}&locale=en_US`;
			const response = await fetchWithRateLimit(url, {
				headers: {
					Authorization: `Bearer ${token}`,
					'Battlenet-Namespace': `profile-${region}`
				}
			});
			attempts.push({ realm, name, status: response.status });
			if (!response.ok) return { result: null, attempts };
			const data = (await response.json()) as BlizzardMythicKeystoneProfile;
			const rating = data?.current_mythic_rating?.rating;
			if (typeof rating !== 'number') return { result: null, attempts };
			return {
				result: {
					score: roundTenths(rating),
					color: ratingColorHex(data.current_mythic_rating?.color),
					source: 'blizzard'
				},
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
		result: { score: null, color: null, source: null },
		attemptsBySource
	};
}
