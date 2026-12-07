import { describe, expect, it } from 'vitest';
import {
	clockTime,
	countdownText,
	keystoneUpgrades,
	nextResetFor,
	parseAffixes,
	parseSeasonInfo,
	regionForVisitor,
	seasonEndFor,
	weekProgress,
	type WeekRun
} from '../mythicWeek';

describe('parseAffixes', () => {
	const json = {
		region: 'us',
		title: "Xal'atath's Bargain: Ascendant, Tyrannical, Fortified, Xal'atath's Guile",
		leaderboard_url: 'https://raiderio.com/mythic-plus-affix-rankings/season-mn-2/all/us',
		affix_details: [
			{
				id: 148,
				name: "Xal'atath's Bargain: Ascendant",
				description: 'While in combat, Xal’atath rains down orbs of cosmic energy.',
				icon: 'inv_nullstone_cosmicvoid',
				icon_url: 'https://cdn.raiderio.net/images/wow/icons/large/inv_nullstone_cosmicvoid.jpg',
				wowhead_url: 'https://wowhead.com/affix=148'
			},
			{
				id: 9,
				name: 'Tyrannical',
				description: 'Bosses have 25% more health.',
				icon_url: 'javascript:alert(1)',
				wowhead_url: 'https://evil.example/affix=9'
			},
			{ name: 'No id' }
		]
	};

	it('reads each affix with its links', () => {
		const week = parseAffixes(json, 'us');
		expect(week?.affixes).toHaveLength(2);
		expect(week?.affixes[0]).toEqual({
			id: 148,
			name: "Xal'atath's Bargain: Ascendant",
			description: 'While in combat, Xal’atath rains down orbs of cosmic energy.',
			iconUrl: 'https://cdn.raiderio.net/images/wow/icons/large/inv_nullstone_cosmicvoid.jpg',
			wowheadUrl: 'https://wowhead.com/affix=148'
		});
	});

	it('drops links to other hosts', () => {
		expect(parseAffixes(json, 'us')?.affixes[1]).toMatchObject({ iconUrl: null, wowheadUrl: null });
	});

	it('returns null without affixes', () => {
		expect(parseAffixes({ affix_details: [] }, 'eu')).toBeNull();
		expect(parseAffixes('nope', 'eu')).toBeNull();
	});
});

describe('parseSeasonInfo and seasonEndFor', () => {
	const json = {
		seasons: [
			{
				slug: 'season-mn-2',
				name: 'MN Season 2',
				starts: { us: '2026-08-18T15:00:00Z', eu: '2026-08-19T04:00:00Z' },
				ends: { us: '2030-01-01T00:00:00Z', eu: '2027-02-24T04:00:00Z' },
				dungeons: [{ challenge_mode_id: 588, name: 'Altar of Fangs', keystone_timer_seconds: 1800 }]
			},
			{ slug: 'season-mn-1', name: 'MN Season 1', starts: {}, ends: {}, dungeons: [] }
		]
	};
	const now = new Date('2026-12-07T10:00:00Z');

	it('reads the season and its dates', () => {
		const info = parseSeasonInfo(json, 'season-mn-2');
		expect(info).toEqual({
			slug: 'season-mn-2',
			name: 'MN Season 2',
			starts: { us: '2026-08-18T15:00:00.000Z', eu: '2026-08-19T04:00:00.000Z' },
			ends: { us: '2030-01-01T00:00:00.000Z', eu: '2027-02-24T04:00:00.000Z' }
		});
		expect(parseSeasonInfo(json, 'season-tww-3')).toBeNull();
	});

	it('treats a season end years away as not announced', () => {
		const info = parseSeasonInfo(json, 'season-mn-2');
		expect(seasonEndFor(info, 'us', now)).toBeNull();
		expect(seasonEndFor(info, 'eu', now)?.toISOString()).toBe('2027-02-24T04:00:00.000Z');
		expect(seasonEndFor(info, 'kr', now)).toBeNull();
		expect(seasonEndFor(null, 'eu', now)).toBeNull();
	});
});

describe('nextResetFor', () => {
	it('gives each region its next weekly reset', () => {
		const now = new Date('2026-12-07T10:00:00Z'); // Monday
		expect(nextResetFor('us', now).toISOString()).toBe('2026-12-08T15:00:00.000Z');
		expect(nextResetFor('eu', now).toISOString()).toBe('2026-12-09T04:00:00.000Z');
		expect(nextResetFor('kr', now).toISOString()).toBe('2026-12-09T23:00:00.000Z');
	});

	it('moves to the following week once the reset has passed', () => {
		const now = new Date('2026-12-08T15:00:00Z');
		expect(nextResetFor('us', now).toISOString()).toBe('2026-12-15T15:00:00.000Z');
	});
});

describe('keystoneUpgrades', () => {
	it('counts +3, +2, +1 and over time', () => {
		expect(keystoneUpgrades(1_000_000, 1_800_000)).toBe(3);
		expect(keystoneUpgrades(1_400_000, 1_800_000)).toBe(2);
		expect(keystoneUpgrades(1_800_000, 1_800_000)).toBe(1);
		expect(keystoneUpgrades(1_800_001, 1_800_000)).toBe(0);
		expect(keystoneUpgrades(1_000, 0)).toBe(0);
	});
});

describe('weekProgress', () => {
	const weekStart = new Date('2026-12-02T04:00:00Z');
	const run = (level: number, completedAt = '2026-12-05T05:18:44.000Z'): WeekRun => ({
		dungeon: 'Ruby Life Pools',
		shortName: 'RLP',
		level,
		upgrades: 1,
		completedAt
	});

	it('unlocks a vault slot at 1, 4 and 8 keys from the 1st, 4th and 8th highest key', () => {
		const runs = [14, 12, 15, 12, 11, 10, 13, 9, 8].map((level) => run(level));
		expect(weekProgress(runs, weekStart)).toEqual({
			keys: 9,
			more: false,
			best: 15,
			vaultSlots: 3,
			vaultLevels: [15, 12, 9]
		});
		expect(weekProgress(runs.slice(0, 3), weekStart)).toMatchObject({
			vaultSlots: 1,
			vaultLevels: [15]
		});
	});

	it('drops keys from before the reset', () => {
		const runs = [run(20, '2026-12-01T20:00:00.000Z'), run(12)];
		expect(weekProgress(runs, weekStart)).toMatchObject({ keys: 1, best: 12, vaultSlots: 1 });
		expect(weekProgress([run(20, '2026-12-01T20:00:00.000Z')], weekStart)).toEqual({
			keys: 0,
			more: false,
			best: null,
			vaultSlots: 0,
			vaultLevels: []
		});
	});

	it('flags a full list from Raider.IO', () => {
		const runs = Array.from({ length: 10 }, () => run(12));
		expect(weekProgress(runs, weekStart)).toMatchObject({ keys: 10, more: true });
	});
});

describe('regionForVisitor', () => {
	it('picks the region a visitor most likely plays in', () => {
		expect(regionForVisitor('KR', 'AS')).toBe('kr');
		expect(regionForVisitor('hk', 'AS')).toBe('tw');
		expect(regionForVisitor('DE', 'EU')).toBe('eu');
		expect(regionForVisitor('ZA', 'AF')).toBe('eu');
		expect(regionForVisitor('TR', 'AS')).toBe('eu');
		expect(regionForVisitor('AU', 'OC')).toBe('us');
		expect(regionForVisitor('BR', 'SA')).toBe('us');
		expect(regionForVisitor('SG', 'AS')).toBe('us');
	});

	it('falls back to the US realms without a location', () => {
		expect(regionForVisitor(null, null)).toBe('us');
		expect(regionForVisitor(undefined)).toBe('us');
	});
});

describe('countdownText and clockTime', () => {
	const MIN = 60_000;

	it('counts down in days, hours or minutes', () => {
		expect(countdownText(2 * 1440 * MIN + 4 * 60 * MIN + 30 * MIN)).toBe('2d 4h');
		expect(countdownText(4 * 60 * MIN + 12 * MIN)).toBe('4h 12m');
		expect(countdownText(12 * MIN)).toBe('12m');
		expect(countdownText(20_000)).toBe('1m');
		expect(countdownText(0)).toBe('now');
	});

	it('writes key times as minutes and seconds', () => {
		expect(clockTime(1_302_000)).toBe('21:42');
		expect(clockTime(1_800_000)).toBe('30:00');
		expect(clockTime(65_400)).toBe('1:05');
	});
});
