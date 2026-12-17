import { describe, expect, it, vi } from 'vitest';
import { ADDON_PROFILES_MAX, buildAddonData, type AddonDataSources } from '../addonData';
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
		keyName: 'velkari',
		name: 'Velkari',
		className: 'Mage'
	},
	characters: [
		{ region: 'eu', realm: 'tarren-mill', name: 'alt', score: 2100 },
		{ region: 'eu', realm: 'tarren-mill', name: 'velkari', score: 3125 }
	],
	gradient: 0.72131234
};

function sources(overrides: Partial<AddonDataSources> = {}): AddonDataSources {
	return {
		regionTitle: vi.fn(async (region) => ({
			...euTitle,
			cutoffs: { ...euTitle.cutoffs, region }
		})),
		scoreTiers: vi.fn(
			async () =>
				[
					[3000, 'ff8000'],
					[0, 'ffffff']
				] as [number, string][]
		),
		rankedProfiles: vi.fn(async () => [profile]),
		log: vi.fn(),
		...overrides
	};
}

describe('buildAddonData', () => {
	it('carries titles and profiles in the contract shape, and no supporters', async () => {
		const src = sources();
		const data = await buildAddonData(src, now);
		expect(data).toMatchObject({ version: 1, generatedAt: now.toISOString() });
		expect(Object.keys(data.titles).sort()).toEqual(['eu', 'kr', 'tw', 'us']);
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
		// The addons show no supporter badge, so the export names no supporter.
		expect(data).not.toHaveProperty('supporters');
		expect(data.profiles).toEqual([
			{
				main: { region: 'eu', realm: 'tarren-mill', name: 'Velkari', className: 'Mage' },
				gradient: 0.721312,
				characters: [
					{ region: 'eu', realm: 'tarren-mill', name: 'velkari', score: 3125 },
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
			regionTitle: vi.fn(async (region) => {
				if (region === 'us') throw new Error('rio down');
				return euTitle;
			})
		});
		const data = await buildAddonData(src, now);
		expect(Object.keys(data.titles)).not.toContain('us');
		expect(data.profiles).toHaveLength(1);
		expect(data.failed).toEqual(['titles']);
		expect(src.log).toHaveBeenCalledTimes(1);
	});

	it('counts a region with no title as failed, so the addons keep their titles', async () => {
		// Raider.IO down on a new worker: the source answers null, it does not throw.
		const src = sources({
			regionTitle: vi.fn(async (region) => (region === 'eu' ? euTitle : null))
		});
		const data = await buildAddonData(src, now);
		expect(data.failed).toEqual(['titles']);
		expect(data.profiles).toHaveLength(1);
		expect(src.log).toHaveBeenCalledWith('no title for us');
	});

	it('marks titles failed, not empty, when no region has one', async () => {
		const src = sources({ regionTitle: vi.fn(async () => null) });
		const data = await buildAddonData(src, now);
		expect(data.titles).toEqual({});
		expect(data.failed).toEqual(['titles']);
	});

	it('leaves profiles out without score colours', async () => {
		const src = sources({ scoreTiers: vi.fn(async () => null) });
		const data = await buildAddonData(src, now);
		expect(data.profiles).toEqual([]);
		expect(data.failed).toEqual(['profiles']);
		expect(src.rankedProfiles).not.toHaveBeenCalled();
	});
});
