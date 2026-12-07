/**
 * Season data from Raider.IO for the This week page, the home page, character
 * pages and the Discord bot: the title cutoff in each region, this week's
 * affixes, and the season's dates and dungeons.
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
import { memoryCacheGetOrSet } from './memoryCache';
import { fetchWithRateLimit } from './scoreSources';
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
/** After a failure, serve the last good copy this long before trying again. */
export const RETRY_AFTER_MS = 2 * MINUTE;
/** A last good copy older than this is not served. */
const KEEP_LAST_GOOD_MS = 24 * 60 * MINUTE;

const lastGood = new Map<string, { value: unknown; at: number }>();
const failedAt = new Map<string, number>();

async function cachedFetch<T>(
	key: string,
	ttlMs: number,
	url: string,
	parse: (json: unknown) => T | null
): Promise<T | null> {
	const fallback = (): T | null => {
		const good = lastGood.get(key);
		return good && Date.now() - good.at < KEEP_LAST_GOOD_MS ? (good.value as T) : null;
	};
	if (Date.now() - (failedAt.get(key) ?? -Infinity) < RETRY_AFTER_MS) return fallback();

	try {
		return await memoryCacheGetOrSet(key, ttlMs, async () => {
			const response = await fetchWithRateLimit(url, undefined, {
				timeoutMs: 5000,
				maxRetries: 1
			});
			if (!response.ok) throw new Error(`Raider.IO answered ${response.status}`);
			const value = parse(await response.json());
			if (value === null) throw new Error('Raider.IO returned no usable data');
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

/** Tests only. */
export function resetRaiderioSeasonCache(): void {
	lastGood.clear();
	failedAt.clear();
}
