import { describe, expect, it, vi } from 'vitest';
import {
	ADDON_PROFILES_MAX,
	buildAddonData,
	supportersForAddon,
	type AddonDataSources
} from '../addonData';
import type { RegionTitle } from '../raiderioSeason';
import type { RankedProfile } from '$lib/calculations/gradientLeaderboard';

const now = new Date('2026-12-09T12:00:00Z');

const euTitle: RegionTitle = {
	cutoffs: {
		region: 'eu',
		updatedAt: '2026-12-09T10:00:00Z',
		population: 1_200_000,
		title: { score: 3521.4, players: 1200 },
		top1: { score: 3300, players: 12000 },
		history: [],
		milestones: [
			{ name: 'Keystone Legend', score: 3000, players: 9000, share: 0.0075 },
			{ name: 'Keystone Myth', score: 3600, players: 200, share: 0.0002 }
		]
	},
	trend: {
		current: 3521.4,
		thisWeek: 12.3,
		perWeek: 30.1,
		projected: 3610,
		projectedAt: '2027-01-06T00:00:00.000Z',
		toSeasonEnd: false
	}
};

const profile: RankedProfile = {
	userId: 'u1',
	main: {
		region: 'eu',
		realm: 'tarren-mill',
		keyName: 'braunerr',
		name: 'Braunerr',
		className: 'Mage'
	},
	characters: [
		{ region: 'eu', realm: 'tarren-mill', name: 'alt', score: 2100 },
		{ region: 'eu', realm: 'tarren-mill', name: 'braunerr', score: 3125 }
	],
	gradient: 0.72131234
};

function sources(overrides: Partial<AddonDataSources> = {}): AddonDataSources {
	return {
		regionTitle: vi.fn(async (region) => (region === 'eu' ? euTitle : null)),
		scoreTiers: vi.fn(
			async () =>
				[
					[3000, 'ff8000'],
					[0, 'ffffff']
				] as [number, string][]
		),
		supporterCharacters: vi.fn(async () => [
			{ region: 'eu', realm: 'tarren-mill', name: 'braunerr' },
			{ region: 'us', realm: 'stormrage', name: 'hidden' }
		]),
		hiddenAmong: vi.fn(async () => new Set(['us:stormrage:hidden'])),
		rankedProfiles: vi.fn(async () => [profile]),
		log: vi.fn(),
		...overrides
	};
}

describe('buildAddonData', () => {
	it('carries titles, supporters and profiles in the contract shape', async () => {
		const src = sources();
		const data = await buildAddonData(src, now);
		expect(data).toMatchObject({ version: 1, generatedAt: now.toISOString() });
		expect(Object.keys(data.titles)).toEqual(['eu']);
		expect(data.titles.eu).toEqual({
			cutoff: 3521.4,
			players: 1200,
			population: 1_200_000,
			thisWeek: 12.3,
			perWeek: 30.1,
			projected: 3610,
			projectedAt: '2027-01-06T00:00:00.000Z',
			toSeasonEnd: false,
			updatedAt: '2026-12-09T10:00:00Z',
			milestones: [
				{ name: 'Keystone Myth', score: 3600, players: 200, share: 0.0002 },
				{ name: 'Keystone Legend', score: 3000, players: 9000, share: 0.0075 }
			]
		});
		expect(data.supporters).toEqual([{ region: 'eu', realm: 'tarren-mill', name: 'braunerr' }]);
		expect(data.profiles).toEqual([
			{
				main: { region: 'eu', realm: 'tarren-mill', name: 'Braunerr', className: 'Mage' },
				gradient: 0.721312,
				characters: [
					{ region: 'eu', realm: 'tarren-mill', name: 'braunerr', score: 3125 },
					{ region: 'eu', realm: 'tarren-mill', name: 'alt', score: 2100 }
				]
			}
		]);
		expect(src.rankedProfiles).toHaveBeenCalledWith(expect.anything(), ADDON_PROFILES_MAX);
		expect(data.failed).toEqual([]);
		expect(src.log).not.toHaveBeenCalled();
	});

	it('keeps the other parts when one source fails', async () => {
		const src = sources({
			supporterCharacters: vi.fn(async () => {
				throw new Error('db down');
			}),
			regionTitle: vi.fn(async (region) => {
				if (region === 'us') throw new Error('rio down');
				return region === 'eu' ? euTitle : null;
			})
		});
		const data = await buildAddonData(src, now);
		expect(data.supporters).toEqual([]);
		expect(Object.keys(data.titles)).toEqual(['eu']);
		expect(data.profiles).toHaveLength(1);
		expect(data.failed).toEqual(['titles', 'supporters']);
		expect(src.log).toHaveBeenCalledTimes(2);
	});

	it('leaves profiles out without score colours', async () => {
		const src = sources({ scoreTiers: vi.fn(async () => null) });
		const data = await buildAddonData(src, now);
		expect(data.profiles).toEqual([]);
		expect(data.failed).toEqual(['profiles']);
		expect(src.rankedProfiles).not.toHaveBeenCalled();
	});
});

describe('supportersForAddon', () => {
	it('lists each character once, lowercase, sorted, without hidden pages', () => {
		expect(
			supportersForAddon(
				[
					{ region: 'us', realm: 'stormrage', name: 'Zed' },
					{ region: 'eu', realm: 'tarren-mill', name: 'braunerr' },
					{ region: 'us', realm: 'stormrage', name: 'zed' },
					{ region: 'eu', realm: 'draenor', name: 'gone' }
				],
				new Set(['eu:draenor:gone'])
			)
		).toEqual([
			{ region: 'eu', realm: 'tarren-mill', name: 'braunerr' },
			{ region: 'us', realm: 'stormrage', name: 'zed' }
		]);
	});
});
