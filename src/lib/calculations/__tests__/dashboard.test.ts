import { describe, expect, it } from 'vitest';
import { summarizeMain, type SummaryInput } from '../dashboard';
import { TITLE_LABEL } from '../titleCutoff';
import { dungeons } from '$lib/types/dungeons';
import { scoreFormula } from '../keystoneCalculations';

/** Monday 7 Dec 2026; the EU week started Wednesday 2 Dec 04:00 UTC. */
const NOW = new Date('2026-12-07T10:00:00Z');

/** Every dungeon timed at `level` (+1), so the score is the sum of the runs. */
function runsAt(level: number) {
	return dungeons.map((d) => ({
		dungeon: d.value,
		mythic_level: level,
		num_keystone_upgrades: 1,
		score: scoreFormula(level, 1)
	}));
}

function input(overrides: Partial<SummaryInput> = {}): SummaryInput {
	const runs = runsAt(9);
	return {
		region: 'eu',
		score: runs.reduce((sum, r) => sum + r.score, 0),
		runs,
		weekRuns: [],
		hasMythicPlus: true,
		weekGain: 12.5,
		goal: null,
		cutoffs: null,
		trend: null,
		now: NOW,
		...overrides
	};
}

const run = (level: number, completedAt: string) => ({
	dungeon: 'Murder Row',
	shortName: 'MR',
	level,
	upgrades: 1,
	completedAt
});

describe('summarizeMain', () => {
	it('counts keys since the reset and the Great Vault slots they unlock', () => {
		const summary = summarizeMain(
			input({
				weekRuns: [
					run(14, '2026-12-06T20:00:00Z'),
					run(12, '2026-12-05T20:00:00Z'),
					run(12, '2026-12-03T20:00:00Z'),
					run(11, '2026-12-02T20:00:00Z'),
					// Before Wednesday's reset: last week.
					run(16, '2026-12-01T20:00:00Z')
				]
			})
		);
		expect(summary.week).toMatchObject({
			keys: 4,
			best: 14,
			vaultSlots: 2,
			vaultLevels: [14, 11],
			nextReset: '2026-12-09T04:00:00.000Z'
		});
	});

	it('plans toward the next achievement when there is no goal', () => {
		const summary = summarizeMain(input());
		expect(summary.score).toBeLessThan(2500);
		expect(summary.target).toEqual({ label: 'Keystone Hero', score: 2500, goal: false });
		expect(summary.nextKeys.length).toBeGreaterThan(0);
		expect(summary.nextKeys.length).toBeLessThanOrEqual(3);
		expect(summary.nextKeys.every((step) => step.toLevel > 9)).toBe(true);
		expect(summary.planKeys).toBeGreaterThanOrEqual(summary.nextKeys.length);
		expect(summary.reachable).toBe(true);
	});

	it('plans toward an open goal and measures the way there', () => {
		const base = input();
		const summary = summarizeMain(
			input({
				goal: { targetScore: base.score + 200, startScore: base.score - 200, achievedAt: null }
			})
		);
		expect(summary.target).toEqual({ label: 'Your goal', score: base.score + 200, goal: true });
		expect(summary.goal).toMatchObject({ achieved: false, progress: 0.5 });
	});

	it('falls back to the next achievement once the goal is reached', () => {
		const base = input();
		const summary = summarizeMain(
			input({ goal: { targetScore: base.score - 10, startScore: 1500, achievedAt: null } })
		);
		expect(summary.goal).toMatchObject({ achieved: true, progress: 1 });
		expect(summary.target.goal).toBe(false);
	});

	it('aims for the next hundred above every achievement without Raider.IO', () => {
		const runs = runsAt(20);
		const score = runs.reduce((sum, r) => sum + r.score, 0);
		const summary = summarizeMain(input({ runs, score }));
		const next = (Math.floor(score / 100) + 1) * 100;
		expect(summary.target).toEqual({
			label: `${next.toLocaleString('en-US')} score`,
			score: next,
			goal: false
		});
		expect(summary.title).toBeNull();
	});

	it('measures the distance to the season title', () => {
		const trend = {
			current: 3200,
			thisWeek: 5,
			perWeek: 10,
			projected: 3240,
			projectedAt: '2027-01-04T10:00:00.000Z',
			toSeasonEnd: false
		};
		const cutoffs = {
			region: 'eu',
			updatedAt: null,
			population: 1000,
			title: { score: 3200, players: 1 },
			top1: null,
			history: [],
			milestones: []
		};
		const summary = summarizeMain(input({ trend, cutoffs }));
		expect(summary.title).toMatchObject({
			cutoff: 3200,
			inRange: false,
			projected: 3240,
			projectedAt: '2027-01-04T10:00:00.000Z'
		});
		expect(summary.title!.gap).toBeCloseTo(3200 - summary.score, 1);
		// Past the last achievement in the list, the title is next.
		const high = summarizeMain(input({ trend, cutoffs, score: 3100 }));
		expect(high.target).toEqual({ label: TITLE_LABEL, score: 3240, goal: false });
	});
});
