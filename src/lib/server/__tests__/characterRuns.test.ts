import { beforeEach, describe, expect, it, vi } from 'vitest';

const lookups = vi.hoisted(() => ({
	getStoredRuns: vi.fn(),
	saveCharacterLookups: vi.fn()
}));
// Battle.net answers by path: JSON, null for a 404, or a failure.
const blizzard = vi.hoisted(() => ({
	answers: new Map<string, unknown>(),
	failing: new Set<string>(),
	asked: [] as string[],
	/** The options each reader was made with, by namespace. */
	readers: [] as { namespace: string; options: unknown }[]
}));

vi.mock('$lib/db/characterLookups', () => lookups);
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => ({}) }));
vi.mock('../leaderboards', () => ({
	blizzardReader: (_region: string, namespace: string, options?: unknown) => {
		blizzard.readers.push({ namespace, options });
		return async (path: string) => {
			blizzard.asked.push(path);
			if (blizzard.failing.has(path)) throw new Error(`Blizzard 503 for ${path}`);
			return blizzard.answers.get(path) ?? null;
		};
	}
}));

import {
	checkCharacter,
	fetchCharacterRuns,
	lookupCharacterRuns,
	lookupCharacterSeason
} from '../characterRuns';
import { clearSeasonCache } from '../seasonProfile';

const key = { region: 'eu', realm: 'tarren-mill', name: 'thrall' };
const now = new Date('2026-12-07T12:00:00Z');
const seasonStart = new Date('2026-11-17T15:00:00Z');
const SEASON_PATH = '/profile/wow/character/tarren-mill/thrall/mythic-keystone-profile/season/17';
const SUMMARY_PATH = '/profile/wow/character/tarren-mill/thrall';

const seasonProfile = {
	character: { name: 'Thrall', realm: { slug: 'tarren-mill' } },
	mythic_rating: { rating: 320.4, color: { r: 255, g: 128, b: 0 } },
	best_runs: [
		{
			dungeon: { name: 'Murder Row' },
			keystone_level: 12,
			completed_timestamp: Date.parse('2026-12-05T20:00:00Z'),
			is_completed_within_time: true,
			mythic_rating: { rating: 320.4 },
			members: [
				{
					character: { name: 'Thrall', realm: { slug: 'tarren-mill' } },
					specialization: { id: 63 }
				}
			]
		}
	]
};
const summary = { name: 'Thrall', character_class: { name: 'Shaman' } };

beforeEach(() => {
	vi.clearAllMocks();
	clearSeasonCache();
	blizzard.answers = new Map<string, unknown>([
		['/data/wow/mythic-keystone/season/index', { current_season: { id: 17 } }],
		['/data/wow/mythic-keystone/season/17', { start_timestamp: seasonStart.getTime() }]
	]);
	blizzard.failing = new Set();
	blizzard.asked = [];
	blizzard.readers = [];
	lookups.getStoredRuns.mockResolvedValue(null);
	lookups.saveCharacterLookups.mockResolvedValue(undefined);
});

describe('fetchCharacterRuns', () => {
	it('reads the season score and best runs', async () => {
		blizzard.answers.set(SEASON_PATH, seasonProfile);
		const runs = await fetchCharacterRuns('eu', 'Tarren Mill', 'Thrall');
		expect(runs).toMatchObject({ name: 'Thrall', score: 320.4 });
		// Battle.net's own colour for the score is not passed on.
		expect(runs).not.toHaveProperty('color');
		expect(runs?.runs).toHaveLength(1);
		expect(blizzard.asked).not.toContain(SUMMARY_PATH);
	});

	it('gives a character with no runs this season score 0', async () => {
		blizzard.answers.set(SUMMARY_PATH, summary);
		expect(await fetchCharacterRuns('eu', 'Tarren Mill', 'thrall')).toEqual({
			name: 'Thrall',
			className: 'Shaman',
			score: 0,
			runs: []
		});
	});

	it('is null for a character Battle.net does not have, or when it fails', async () => {
		expect(await fetchCharacterRuns('eu', 'Tarren Mill', 'Thrall')).toBeNull();
		blizzard.failing.add(SEASON_PATH);
		expect(await fetchCharacterRuns('eu', 'Tarren Mill', 'Thrall')).toBeNull();
	});
});

describe('lookupCharacterRuns', () => {
	it('tells a character Battle.net does not have from a Battle.net failure', async () => {
		expect(await lookupCharacterRuns('eu', 'Tarren Mill', 'Thrall')).toEqual({ status: 'none' });

		blizzard.failing.add(SEASON_PATH);
		expect(await lookupCharacterRuns('eu', 'Tarren Mill', 'Thrall')).toEqual({
			status: 'error'
		});

		// No runs, and the summary that would say whether the character exists fails.
		blizzard.failing = new Set([SUMMARY_PATH]);
		expect(await lookupCharacterRuns('eu', 'Tarren Mill', 'Thrall')).toEqual({
			status: 'error'
		});
	});

	it('answers a found character with its runs', async () => {
		blizzard.answers.set(SEASON_PATH, seasonProfile);
		expect(await lookupCharacterRuns('eu', 'Tarren Mill', 'Thrall')).toMatchObject({
			status: 'ok',
			character: { name: 'Thrall', score: 320.4 }
		});
	});
});

describe('lookupCharacterSeason', () => {
	it('asks Battle.net nothing for a region it does not serve', async () => {
		expect(await lookupCharacterSeason('cn', 'Tarren Mill', 'Thrall')).toEqual({
			season: null,
			result: { status: 'none' }
		});
		expect(blizzard.asked).toEqual([]);
	});
});

describe('checkCharacter', () => {
	it('stores a found profile and its weekly rows', async () => {
		blizzard.answers.set(SEASON_PATH, seasonProfile);
		const result = await checkCharacter(key, { now });
		expect(result).toMatchObject({ status: 'ok', profile: { score: 320.4 } });
		expect(lookups.saveCharacterLookups).toHaveBeenCalledWith(
			[expect.objectContaining({ key, displayName: 'Thrall', profile: expect.anything() })],
			now,
			expect.objectContaining({ seasonStart })
		);
	});

	it('stores a character with no runs without a score, and answers score 0', async () => {
		blizzard.answers.set(SUMMARY_PATH, summary);
		const result = await checkCharacter(key, { now });
		expect(result).toEqual({
			status: 'ok',
			profile: { score: 0, runs: [], name: 'Thrall', className: 'Shaman' }
		});
		expect(lookups.saveCharacterLookups).toHaveBeenCalledWith(
			[expect.objectContaining({ displayName: 'Thrall', className: 'Shaman', profile: null })],
			now,
			expect.anything()
		);
	});

	it('stores nothing for a name Battle.net does not have', async () => {
		expect(await checkCharacter(key, { now })).toEqual({ status: 'none' });
		expect(lookups.saveCharacterLookups).not.toHaveBeenCalled();
	});

	it('passes maxRetries to every Battle.net reader, season, profile and summary', async () => {
		blizzard.answers.set(SUMMARY_PATH, summary);
		await checkCharacter(key, { now, maxRetries: 0 });
		expect(blizzard.asked).toContain(SUMMARY_PATH);
		expect(blizzard.readers.map((r) => r.namespace).sort()).toEqual([
			'dynamic',
			'profile',
			'profile'
		]);
		for (const reader of blizzard.readers) expect(reader.options).toEqual({ maxRetries: 0 });
	});

	it('leaves the retries at their default when maxRetries is not given', async () => {
		blizzard.answers.set(SEASON_PATH, seasonProfile);
		await checkCharacter(key, { now });
		expect(blizzard.readers.length).toBeGreaterThan(0);
		for (const reader of blizzard.readers) expect(reader.options).toEqual({});
	});

	it('stores nothing when Battle.net fails', async () => {
		blizzard.failing.add(SEASON_PATH);
		expect(await checkCharacter(key, { now })).toEqual({ status: 'error' });
		blizzard.failing = new Set([SUMMARY_PATH]);
		expect(await checkCharacter(key, { now })).toEqual({ status: 'error' });
		expect(lookups.saveCharacterLookups).not.toHaveBeenCalled();
	});
});
