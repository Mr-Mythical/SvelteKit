/**
 * The season title goes to the top 0.1% of rated players in each region.
 * Raider.IO publishes that cutoff, its history over the season and how many
 * players reached each Keystone achievement. Pure helpers: parse the response,
 * work out the recent pace and a projection, and how far a score is from it.
 */
import { REGIONS, isRegion, type Region } from './regions';
import { list, num, obj, round1 } from './util';

export const TITLE_REGIONS = REGIONS;
export type TitleRegion = Region;

export function isTitleRegion(value: string): value is TitleRegion {
	return isRegion(value);
}

export interface CutoffPoint {
	/** Epoch milliseconds. */
	at: number;
	score: number;
	/** Players at or above the cutoff at that time. */
	players: number;
}

export interface Milestone {
	/** Achievement name, e.g. "Keystone Hero". */
	name: string;
	score: number;
	/** Players at or above the score. */
	players: number;
	/** Share of all rated players at or above it, 0 to 1. */
	share: number;
}

export interface SeasonCutoffs {
	region: string;
	/** When Raider.IO last worked out the cutoffs (ISO), if it said. */
	updatedAt: string | null;
	/** Rated players in the region. */
	population: number;
	/** Top 0.1%: the season title. */
	title: { score: number; players: number };
	/** Top 1%. */
	top1: { score: number; players: number } | null;
	/** Title cutoff over the season, oldest first. */
	history: CutoffPoint[];
	/** Highest first. */
	milestones: Milestone[];
}

/** Response keys of the Keystone achievements, highest first. */
const MILESTONE_KEYS: [key: string, name: string][] = [
	['keystoneMyth', 'Keystone Myth'],
	['keystoneLegend', 'Keystone Legend'],
	['keystoneHero', 'Keystone Hero'],
	['keystoneMaster', 'Keystone Master'],
	['keystoneConqueror', 'Keystone Conqueror'],
	['keystoneExplorer', 'Keystone Explorer']
];

/** `/api/v1/mythic-plus/season-cutoffs` → cutoffs; null when the title cutoff is missing. */
export function parseSeasonCutoffs(json: unknown, region: string): SeasonCutoffs | null {
	const cutoffs = obj(obj(json)?.cutoffs);
	const title = obj(obj(cutoffs?.p999)?.all);
	const titleScore = num(title?.quantileMinValue);
	if (!cutoffs || !title || titleScore === null || titleScore <= 0) return null;

	const top1 = obj(obj(cutoffs.p990)?.all);
	const top1Score = num(top1?.quantileMinValue);

	const history = list(obj(obj(cutoffs.graphData)?.p999)?.data)
		.map((raw) => {
			const point = obj(raw);
			return { at: num(point?.x), score: num(point?.y), players: num(point?.total) ?? 0 };
		})
		// The series starts with zeros before anyone has a score.
		.filter((p): p is CutoffPoint => p.at !== null && p.score !== null && p.score > 0)
		.map((p) => ({ ...p, score: round1(p.score) }))
		.sort((a, b) => a.at - b.at);

	const milestones = MILESTONE_KEYS.flatMap(([key, name]) => {
		const entry = obj(cutoffs[key]);
		const score = num(entry?.score);
		if (score === null || score <= 0) return [];
		const all = obj(entry?.all);
		return [
			{
				name,
				score,
				players: num(all?.quantilePopulationCount) ?? 0,
				share: num(all?.quantilePopulationFraction) ?? 0
			}
		];
	}).sort((a, b) => b.score - a.score);

	// Raider.IO writes the date as JavaScript's Date#toString.
	const updated = Date.parse(String(cutoffs.updatedAt ?? ''));
	return {
		region,
		updatedAt: Number.isFinite(updated) ? new Date(updated).toISOString() : null,
		population: num(title.totalPopulationCount) ?? 0,
		title: { score: round1(titleScore), players: num(title.quantilePopulationCount) ?? 0 },
		top1:
			top1Score !== null && top1Score > 0
				? { score: round1(top1Score), players: num(top1?.quantilePopulationCount) ?? 0 }
				: null,
		history,
		milestones
	};
}

const DAY_MS = 24 * 60 * 60 * 1000;
export const WEEK_MS = 7 * DAY_MS;
/** The pace comes from this much recent history. */
const PACE_WINDOW_MS = 14 * DAY_MS;
/** A pace needs points spread over at least this long. */
const PACE_MIN_SPAN_MS = 5 * DAY_MS;
/** Projection horizon while the end of the season is not announced. */
export const PROJECTION_WEEKS = 4;
/** An announced season end further away than this is treated as a placeholder. */
const MAX_PROJECTION_MS = 26 * WEEK_MS;

export interface CutoffTrend {
	current: number;
	/** Change since this week's reset; null without a point from before it. */
	thisWeek: number | null;
	/** Points per week over the last two weeks; null with too little history. */
	perWeek: number | null;
	/** Cutoff at `projectedAt` if the pace holds; null without a pace. Never below `current`. */
	projected: number | null;
	/** ISO time the projection is for. */
	projectedAt: string;
	/** True when `projectedAt` is the announced end of the season. */
	toSeasonEnd: boolean;
}

/** Least-squares slope of score over time, in points per millisecond. */
function slope(points: CutoffPoint[]): number | null {
	const n = points.length;
	if (n < 2) return null;
	const meanX = points.reduce((sum, p) => sum + p.at, 0) / n;
	const meanY = points.reduce((sum, p) => sum + p.score, 0) / n;
	let num = 0;
	let den = 0;
	for (const p of points) {
		num += (p.at - meanX) * (p.score - meanY);
		den += (p.at - meanX) ** 2;
	}
	return den > 0 ? num / den : null;
}

export function cutoffTrend(
	cutoffs: Pick<SeasonCutoffs, 'title' | 'history'>,
	opts: { now: Date; weekStart: Date; seasonEnd?: Date | null }
): CutoffTrend {
	const now = opts.now.getTime();
	const current = cutoffs.title.score;
	const history = cutoffs.history.filter((p) => p.at <= now);

	const beforeReset = history.filter((p) => p.at <= opts.weekStart.getTime()).at(-1);
	const thisWeek = beforeReset ? round1(current - beforeReset.score) : null;

	const recent = history.filter((p) => p.at >= now - PACE_WINDOW_MS);
	const span = recent.length > 1 ? recent[recent.length - 1].at - recent[0].at : 0;
	const perMs = recent.length >= 4 && span >= PACE_MIN_SPAN_MS ? slope(recent) : null;
	const perWeek = perMs === null ? null : round1(perMs * WEEK_MS);

	const end = opts.seasonEnd?.getTime() ?? null;
	const toSeasonEnd = end !== null && end > now && end - now <= MAX_PROJECTION_MS;
	const projectedAt = toSeasonEnd ? end : now + PROJECTION_WEEKS * WEEK_MS;
	const projected =
		perWeek === null
			? null
			: Math.round(Math.max(current, current + (perWeek * (projectedAt - now)) / WEEK_MS));

	return {
		current,
		thisWeek,
		perWeek,
		projected,
		projectedAt: new Date(projectedAt).toISOString(),
		toSeasonEnd
	};
}

export interface TitleStanding {
	cutoff: number;
	/**
	 * Score still needed for today's cutoff, rounded up to a tenth so it is
	 * never 0 while the score is below it; 0 when already in range.
	 */
	gap: number;
	inRange: boolean;
	/** Score needed for the projected cutoff, rounded up the same way; null without a projection. */
	projectedGap: number | null;
}

/**
 * How far `score` is below `target`, rounded up to a tenth: 0 only when the
 * score has reached it. Scores carry more decimals than the cutoff, so
 * rounding to the nearest tenth could say 0 for a score 0.04 short.
 */
export function gapTo(target: number, score: number): number {
	if (score >= target) return 0;
	// toFixed first so float noise (2.0000000001 tenths) does not round up a step.
	const tenths = Math.ceil(Number(((target - score) * 10).toFixed(6)));
	return Math.max(1, tenths) / 10;
}

export function titleStanding(score: number, trend: CutoffTrend): TitleStanding {
	return {
		cutoff: trend.current,
		gap: gapTo(trend.current, score),
		inRange: score >= trend.current,
		projectedGap: trend.projected === null ? null : gapTo(trend.projected, score)
	};
}

/** A character's standing with the projection it is measured against, for pages. */
export interface TitleOutlook extends TitleStanding {
	projected: number | null;
	/** ISO. */
	projectedAt: string;
	toSeasonEnd: boolean;
}

export function titleOutlook(score: number, trend: CutoffTrend): TitleOutlook {
	return {
		...titleStanding(score, trend),
		projected: trend.projected,
		projectedAt: trend.projectedAt,
		toSeasonEnd: trend.toSeasonEnd
	};
}

/**
 * The Keystone achievements and their scores, highest first. Used when
 * Raider.IO is unavailable, and by the Gradient Grinder for the scores a new
 * character is measured at. Midnight Season 2 values.
 */
export const KEYSTONE_ACHIEVEMENTS: readonly Pick<Milestone, 'name' | 'score'>[] = [
	{ name: 'Keystone Myth', score: 3600 },
	{ name: 'Keystone Legend', score: 3000 },
	{ name: 'Keystone Hero', score: 2500 },
	{ name: 'Keystone Master', score: 2000 },
	{ name: 'Keystone Conqueror', score: 1500 },
	{ name: 'Keystone Explorer', score: 1000 }
];

export const TITLE_LABEL = 'Season title (top 0.1%)';

/**
 * The next score worth aiming for: the nearest Keystone achievement or the
 * title (its projected cutoff when there is one) above the score. Null once
 * the score is above every target.
 */
export function nextTarget(
	score: number,
	cutoffs: SeasonCutoffs | null,
	trend: CutoffTrend | null
): { label: string; score: number } | null {
	const milestones = cutoffs?.milestones.length ? cutoffs.milestones : KEYSTONE_ACHIEVEMENTS;
	const targets = milestones.map((m) => ({ label: m.name, score: m.score }));
	if (cutoffs) {
		// Early in a season the title cutoff sits below the top achievements.
		targets.push({
			label: TITLE_LABEL,
			score: Math.ceil(Math.max(cutoffs.title.score, trend?.projected ?? 0))
		});
	}
	return targets.filter((t) => t.score > score).sort((a, b) => a.score - b.score)[0] ?? null;
}
