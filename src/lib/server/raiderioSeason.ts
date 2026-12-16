/**
 * Season data from Raider.IO for the This week page, the home page, character
 * pages and the Discord bot: the title cutoff in each region, this week's
 * affixes, the season's dates and dungeons, and the colours of Mythic+
 * scores, which every page uses.
 *
 * Each worker keeps a copy for a while. When Raider.IO fails it serves the last
 * good copy (up to a day old) and waits a couple of minutes before asking again,
 * so an outage never turns into a request per page view.
 */
import { RAIDERIO_EXPANSION_ID, RAIDERIO_SEASON } from '$lib/data/season';
import {
	cutoffTrend,
	parseSeasonCutoffs,
	type CutoffTrend,
	type SeasonCutoffs,
	type TitleRegion
} from '$lib/calculations/titleCutoff';
import {
	parseAffixes,
	parseSeasonInfo,
	seasonEndFor,
	type SeasonInfo,
	type WeekAffixes
} from '$lib/calculations/mythicWeek';
import { weekStartFor } from '$lib/calculations/goalPlan';
import { isScoreTiers, parseScoreTiers, type ScoreTier } from '$lib/calculations/scoreColor';
import { memoryCacheGetOrSet } from './memoryCache';
import { discardBody, fetchWithRateLimit } from './scoreSources';
import { logServerError } from './logger';

const BASE = 'https://raider.io/api/v1/mythic-plus';
const MINUTE = 60 * 1000;
/** Raider.IO recomputes cutoffs about hourly. */
const CUTOFFS_TTL_MS = 30 * MINUTE;
const AFFIXES_TTL_MS = 60 * MINUTE;
/** Right after a reset Raider.IO may still list last week's affixes for a moment. */
const AFFIXES_AFTER_RESET_TTL_MS = 5 * MINUTE;
const AFTER_RESET_MS = 2 * 60 * MINUTE;
const SEASON_TTL_MS = 12 * 60 * MINUTE;
/** Raider.IO moves the score colours slowly, over days. */
const SCORE_TIERS_TTL_MS = 6 * 60 * MINUTE;
/** After a failure, serve the last good copy this long before trying again. */
export const RAIDERIO_RETRY_AFTER_MS = 2 * MINUTE;
/** A last good copy older than this is not served. */
const KEEP_LAST_GOOD_MS = 24 * 60 * MINUTE;

const lastGood = new Map<string, { value: unknown; at: number }>();
const failedAt = new Map<string, number>();

/** This worker's copy of a value, with the failure rules above. `load` throws when it has nothing. */
async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T | null> {
	const fallback = (): T | null => {
		const good = lastGood.get(key);
		return good && Date.now() - good.at < KEEP_LAST_GOOD_MS ? (good.value as T) : null;
	};
	if (Date.now() - (failedAt.get(key) ?? -Infinity) < RAIDERIO_RETRY_AFTER_MS) return fallback();

	try {
		return await memoryCacheGetOrSet(key, ttlMs, async () => {
			const value = await load();
			lastGood.set(key, { value, at: Date.now() });
			failedAt.delete(key);
			return value;
		});
	} catch (error) {
		failedAt.set(key, Date.now());
		logServerError('raiderioSeason', `${key} failed`, error);
		return fallback();
	}
}

async function raiderIoJson<T>(url: string, parse: (json: unknown) => T | null): Promise<T> {
	const response = await fetchWithRateLimit(url, undefined, { timeoutMs: 5000, maxRetries: 1 });
	if (!response.ok) {
		await discardBody(response);
		throw new Error(`Raider.IO answered ${response.status}`);
	}
	const value = parse(await response.json());
	if (value === null) throw new Error('Raider.IO returned no usable data');
	return value;
}

function cachedFetch<T>(
	key: string,
	ttlMs: number,
	url: string,
	parse: (json: unknown) => T | null
): Promise<T | null> {
	return cached(key, ttlMs, () => raiderIoJson(url, parse));
}

export function getSeasonCutoffs(region: TitleRegion): Promise<SeasonCutoffs | null> {
	return cachedFetch(
		`rio:cutoffs:${region}`,
		CUTOFFS_TTL_MS,
		`${BASE}/season-cutoffs?season=${RAIDERIO_SEASON}&region=${region}`,
		(json) => parseSeasonCutoffs(json, region)
	);
}

export function getWeekAffixes(
	region: TitleRegion,
	now: Date = new Date()
): Promise<WeekAffixes | null> {
	// One entry per week, so last week's affixes are never served after a reset.
	const weekStart = weekStartFor(region, now);
	const justReset = now.getTime() - weekStart.getTime() < AFTER_RESET_MS;
	return cachedFetch(
		`rio:affixes:${region}:${weekStart.toISOString()}`,
		justReset ? AFFIXES_AFTER_RESET_TTL_MS : AFFIXES_TTL_MS,
		`${BASE}/affixes?region=${region}&locale=en`,
		(json) => parseAffixes(json, region)
	);
}

export function getSeasonInfo(): Promise<SeasonInfo | null> {
	return cachedFetch(
		'rio:season',
		SEASON_TTL_MS,
		`${BASE}/static-data?expansion_id=${RAIDERIO_EXPANSION_ID}`,
		(json) => parseSeasonInfo(json, RAIDERIO_SEASON)
	);
}

export interface RegionTitle {
	cutoffs: SeasonCutoffs;
	trend: CutoffTrend;
}

/** The title cutoff in a region with this week's change, the pace and the projection. */
export async function getRegionTitle(
	region: TitleRegion,
	now: Date = new Date()
): Promise<RegionTitle | null> {
	const [cutoffs, season] = await Promise.all([getSeasonCutoffs(region), getSeasonInfo()]);
	if (!cutoffs) return null;
	const trend = cutoffTrend(cutoffs, {
		now,
		weekStart: weekStartFor(region, now),
		seasonEnd: seasonEndFor(season, region, now)
	});
	return { cutoffs, trend };
}

/**
 * Every page carries the score colours, and a new worker starts without a
 * copy. Cloudflare's cache holds one per data centre, shared by its workers,
 * so only the first of them asks Raider.IO. The address is only a cache key.
 */
const SHARED_TIERS_KEY = `https://mrmythical.com/__cache/score-tiers/v1/${RAIDERIO_SEASON}`;

async function readSharedTiers(platform: App.Platform | undefined): Promise<ScoreTier[] | null> {
	try {
		const hit = await platform?.caches?.default?.match(SHARED_TIERS_KEY);
		const tiers: unknown = hit?.ok ? await hit.json() : null;
		return isScoreTiers(tiers) ? tiers : null;
	} catch {
		// No cache here (local dev), or an unreadable entry: ask Raider.IO.
		return null;
	}
}

function writeSharedTiers(platform: App.Platform | undefined, tiers: ScoreTier[]): void {
	const cache = platform?.caches?.default;
	if (!cache) return;
	const put = cache
		.put(
			SHARED_TIERS_KEY,
			new Response(JSON.stringify(tiers), {
				headers: {
					'Content-Type': 'application/json',
					'Cache-Control': `public, max-age=${SCORE_TIERS_TTL_MS / 1000}`
				}
			})
		)
		.catch(() => {});
	platform?.context?.waitUntil?.(put);
}

/** Raider.IO's colour for each score this season (see $lib/calculations/scoreColor). */
export function getScoreTiers(platform?: App.Platform): Promise<ScoreTier[] | null> {
	return cached('rio:score-tiers', SCORE_TIERS_TTL_MS, async () => {
		const shared = await readSharedTiers(platform);
		if (shared) return shared;
		const tiers = await raiderIoJson(
			`${BASE}/score-tiers?season=${RAIDERIO_SEASON}`,
			parseScoreTiers
		);
		writeSharedTiers(platform, tiers);
		return tiers;
	});
}

/**
 * The score colours for a page that is being rendered: the copy at hand, or
 * null when getting one takes longer than `waitMs`. No page waits longer
 * than that for colours; the load finishes in the background, so the next
 * page has them.
 */
export function getScoreTiersWithin(
	waitMs: number,
	platform?: App.Platform
): Promise<ScoreTier[] | null> {
	const load = getScoreTiers(platform);
	platform?.context?.waitUntil?.(load);
	let timer: ReturnType<typeof setTimeout> | undefined;
	const gaveUp = new Promise<null>((resolve) => {
		timer = setTimeout(() => resolve(null), waitMs);
	});
	return Promise.race([load, gaveUp]).finally(() => clearTimeout(timer));
}

/** Tests only. */
export function resetRaiderioSeasonCache(): void {
	lastGood.clear();
	failedAt.clear();
}
