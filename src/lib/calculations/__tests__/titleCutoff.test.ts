import { describe, expect, it } from 'vitest';
import {
	cutoffTrend,
	gapTo,
	isTitleRegion,
	nextTarget,
	parseSeasonCutoffs,
	titleStanding,
	TITLE_LABEL,
	WEEK_MS
} from '../titleCutoff';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-07T10:07:42Z');
/** EU reset before NOW: Wednesday 2026-12-02 04:00 UTC. */
const WEEK_START = new Date('2026-12-02T04:00:00Z');

/** Daily points, newest first like Raider.IO, rising `perDay` a day to `last`. */
function series(last: number, perDay: number, days: number) {
	return Array.from({ length: days }, (_, i) => ({
		x: NOW - i * DAY,
		y: Math.round((last - i * perDay) * 100) / 100,
		total: 748 - i
	}));
}

/** Same shape as Raider.IO's season-cutoffs response, trimmed. */
function response(overrides: Record<string, unknown> = {}) {
	const entry = (min: number, count: number, fraction: number) => ({
		quantile: 1 - fraction,
		quantileMinValue: min,
		quantilePopulationCount: count,
		quantilePopulationFraction: fraction,
		totalPopulationCount: 746708
	});
	return {
		cutoffs: {
			updatedAt: 'Mon Dec 07 2026 10:07:42 GMT+0000 (Coordinated Universal Time)',
			region: { name: 'United States & Oceania', slug: 'us', short_name: 'US' },
			p999: {
				horde: entry(3944.69, 361, 0.001),
				all: entry(4108.14, 748, 0.001),
				allColor: '#f36c59'
			},
			p990: { all: entry(3893.48, 7467, 0.01) },
			graphData: {
				p999: {
					type: 'spline',
					name: 'Top 0.1%',
					data: [...series(4108.14, 1, 30), { x: NOW - 120 * DAY, y: 0, total: 0 }]
				}
			},
			keystoneHero: { score: 2500, all: entry(2499.23, 356181, 0.477) },
			keystoneMyth: { score: 3600, all: entry(3600.4, 8962, 0.012) },
			keystoneMaster: { score: 2000, all: entry(2000.1, 520000, 0.696) },
			...overrides
		},
		ui: { region: 'us', season: 'season-mn-2' }
	};
}

describe('parseSeasonCutoffs', () => {
	it('reads the title cutoff, top 1% and population', () => {
		const cutoffs = parseSeasonCutoffs(response(), 'us');
		expect(cutoffs).toMatchObject({
			region: 'us',
			updatedAt: '2026-12-07T10:07:42.000Z',
			population: 746708,
			title: { score: 4108.1, players: 748 },
			top1: { score: 3893.5, players: 7467 }
		});
	});

	it('keeps the history oldest first and drops the zeros before the season starts', () => {
		const { history } = parseSeasonCutoffs(response(), 'us')!;
		expect(history).toHaveLength(30);
		expect(history[0].at).toBeLessThan(history[29].at);
		expect(history.at(-1)).toEqual({ at: NOW, score: 4108.1, players: 748 });
		expect(history.every((p) => p.score > 0)).toBe(true);
	});

	it('lists the Keystone achievements highest first', () => {
		const { milestones } = parseSeasonCutoffs(response(), 'us')!;
		expect(milestones.map((m) => [m.name, m.score])).toEqual([
			['Keystone Myth', 3600],
			['Keystone Hero', 2500],
			['Keystone Master', 2000]
		]);
		expect(milestones[1]).toMatchObject({ players: 356181, share: 0.477 });
	});

	it('returns null without a title cutoff', () => {
		expect(parseSeasonCutoffs(response({ p999: {} }), 'us')).toBeNull();
		expect(parseSeasonCutoffs({ error: 'Bad Request' }, 'us')).toBeNull();
		expect(parseSeasonCutoffs(null, 'us')).toBeNull();
	});
});

describe('cutoffTrend', () => {
	const cutoffs = parseSeasonCutoffs(response(), 'us')!;

	it('measures this week and the recent pace', () => {
		const trend = cutoffTrend(cutoffs, { now: new Date(NOW), weekStart: WEEK_START });
		// The last point before Wednesday's reset is Tuesday 10:07, six days back.
		expect(trend.thisWeek).toBe(6);
		expect(trend.perWeek).toBe(7);
		expect(trend.toSeasonEnd).toBe(false);
	});

	it('projects four weeks ahead while the season end is unknown', () => {
		const trend = cutoffTrend(cutoffs, { now: new Date(NOW), weekStart: WEEK_START });
		expect(trend.projectedAt).toBe(new Date(NOW + 4 * WEEK_MS).toISOString());
		expect(trend.projected).toBe(Math.round(4108.1 + 28));
	});

	it('projects to an announced season end', () => {
		const seasonEnd = new Date(NOW + 2 * WEEK_MS);
		const trend = cutoffTrend(cutoffs, { now: new Date(NOW), weekStart: WEEK_START, seasonEnd });
		expect(trend.toSeasonEnd).toBe(true);
		expect(trend.projectedAt).toBe(seasonEnd.toISOString());
		expect(trend.projected).toBe(Math.round(4108.1 + 14));
	});

	it('ignores a placeholder season end years away', () => {
		const seasonEnd = new Date('2030-01-01T00:00:00Z');
		const trend = cutoffTrend(cutoffs, { now: new Date(NOW), weekStart: WEEK_START, seasonEnd });
		expect(trend.toSeasonEnd).toBe(false);
	});

	it('never projects below the current cutoff', () => {
		const falling = {
			title: { score: 4000, players: 700 },
			history: Array.from({ length: 10 }, (_, i) => ({
				at: NOW - i * DAY,
				score: 4000 + i * 2,
				players: 700
			})).reverse()
		};
		const trend = cutoffTrend(falling, { now: new Date(NOW), weekStart: WEEK_START });
		expect(trend.perWeek).toBeLessThan(0);
		expect(trend.projected).toBe(4000);
	});

	it('has no pace or weekly change early in the season', () => {
		const early = {
			title: { score: 2800, players: 90 },
			history: [
				{ at: NOW - DAY, score: 2700, players: 60 },
				{ at: NOW, score: 2800, players: 90 }
			]
		};
		const trend = cutoffTrend(early, { now: new Date(NOW), weekStart: new Date(NOW - 2 * DAY) });
		expect(trend.perWeek).toBeNull();
		expect(trend.projected).toBeNull();
		expect(trend.thisWeek).toBeNull();
	});
});

describe('titleStanding', () => {
	const trend = cutoffTrend(parseSeasonCutoffs(response(), 'us')!, {
		now: new Date(NOW),
		weekStart: WEEK_START
	});

	it('says how far a score is from today and the projected cutoff', () => {
		expect(titleStanding(3912.4, trend)).toEqual({
			cutoff: 4108.1,
			gap: 195.7,
			inRange: false,
			projectedGap: 223.6
		});
	});

	it('is in range at or above the cutoff', () => {
		expect(titleStanding(4200, trend)).toMatchObject({ gap: 0, inRange: true, projectedGap: 0 });
	});

	it('never says 0 to go while the score is below the cutoff', () => {
		// The cutoff is 4108.1; scores carry more decimals than that.
		expect(titleStanding(4108.06, trend)).toMatchObject({ gap: 0.1, inRange: false });
		expect(titleStanding(4107.7, trend)).toMatchObject({ gap: 0.4, inRange: false });
		expect(titleStanding(4108.1, trend)).toMatchObject({ gap: 0, inRange: true });
	});
});

describe('gapTo', () => {
	it('rounds up to a tenth and is 0 only once the target is reached', () => {
		expect(gapTo(100, 100)).toBe(0);
		expect(gapTo(100, 100.5)).toBe(0);
		expect(gapTo(100, 99.99)).toBe(0.1);
		expect(gapTo(100, 99.91)).toBe(0.1);
		expect(gapTo(100, 99.89)).toBe(0.2);
		// Float noise must not add a tenth: 4108.1 - 4107.8 is 0.3000000000002.
		expect(gapTo(4108.1, 4107.8)).toBe(0.3);
		expect(gapTo(4108.1, 3912.4)).toBe(195.7);
	});
});

describe('isTitleRegion', () => {
	it('knows the four regions', () => {
		expect(['us', 'eu', 'kr', 'tw'].every(isTitleRegion)).toBe(true);
		expect(isTitleRegion('cn')).toBe(false);
	});
});

describe('nextTarget', () => {
	const cutoffs = parseSeasonCutoffs(response(), 'us')!;
	const trend = cutoffTrend(cutoffs, { now: new Date(NOW), weekStart: WEEK_START });

	it('aims for the next Keystone achievement', () => {
		expect(nextTarget(2310, cutoffs, trend)).toEqual({ label: 'Keystone Hero', score: 2500 });
		expect(nextTarget(2500, cutoffs, trend)).toEqual({ label: 'Keystone Myth', score: 3600 });
	});

	it('aims for the projected title cutoff above the last achievement', () => {
		expect(nextTarget(3700, cutoffs, trend)).toEqual({ label: TITLE_LABEL, score: 4136 });
	});

	it('aims for the title first while its cutoff is below the next achievement', () => {
		const early = { ...cutoffs, title: { score: 2840.2, players: 90 } };
		expect(nextTarget(2700, early, null)).toEqual({ label: TITLE_LABEL, score: 2841 });
		expect(nextTarget(2900, early, null)).toEqual({ label: 'Keystone Myth', score: 3600 });
	});

	it('has nothing left above the projected cutoff', () => {
		expect(nextTarget(4300, cutoffs, trend)).toBeNull();
	});

	it('falls back to the season achievements without Raider.IO', () => {
		expect(nextTarget(2950, null, null)).toEqual({ label: 'Keystone Legend', score: 3000 });
		expect(nextTarget(3700, null, null)).toBeNull();
	});
});
