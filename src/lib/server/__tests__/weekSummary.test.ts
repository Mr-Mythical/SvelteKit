import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ topRunsSince: vi.fn() }));
const profiles = vi.hoisted(() => ({ hiddenAmong: vi.fn() }));
const rio = vi.hoisted(() => ({ getRegionTitle: vi.fn(), getWeekAffixes: vi.fn() }));
vi.mock('$lib/db/weeklyRuns', () => db);
vi.mock('$lib/db/publicProfiles', () => profiles);
vi.mock('$lib/server/raiderioSeason', () => rio);
vi.mock('$lib/server/siteSearch', () => ({
	realmName: (_region: string, slug: string) => (slug === 'tarren-mill' ? 'Tarren Mill' : slug)
}));
vi.mock('$lib/server/logger', () => ({ logServerError: vi.fn() }));

import { loadWeekSummary } from '../weekSummary';
import { memoryCacheDelete } from '../memoryCache';

/** Monday 7 Dec 2026; the EU week started Wednesday 2 Dec 04:00 UTC. */
const NOW = new Date('2026-12-07T10:00:00Z');
const EU_WEEK = '2026-12-02T04:00:00.000Z';

const thrall = {
	realm: 'tarren-mill',
	name: 'thrall',
	displayName: 'Thrall',
	className: 'Warrior',
	specName: 'Protection',
	role: 'tank' as const
};

beforeEach(() => {
	vi.clearAllMocks();
	memoryCacheDelete(`week:top:eu:${EU_WEEK}:20`);
	rio.getWeekAffixes.mockResolvedValue({ region: 'eu', affixes: [{ id: 9, name: 'Tyrannical' }] });
	rio.getRegionTitle.mockResolvedValue(null);
	profiles.hiddenAmong.mockResolvedValue(new Set());
});

describe('loadWeekSummary', () => {
	it('names the dungeons, counts upgrades and links the members', async () => {
		db.topRunsSince.mockResolvedValue([
			{
				id: 7,
				dungeonId: 586,
				level: 22,
				durationMs: 1_300_000,
				completedAt: new Date('2026-12-06T21:00:00Z'),
				members: [thrall]
			},
			// Not in this season's pool: left out.
			{ id: 8, dungeonId: 375, level: 25, durationMs: 1, completedAt: new Date(), members: [] }
		]);
		const week = await loadWeekSummary('eu', NOW);

		expect(db.topRunsSince).toHaveBeenCalledWith('eu', new Date(EU_WEEK), 20);
		expect(week.weekStart).toBe(EU_WEEK);
		expect(week.affixes).toEqual([{ id: 9, name: 'Tyrannical' }]);
		expect(week.topRuns).toEqual([
			{
				id: 7,
				dungeon: 'Den of Nalorakk',
				shortName: 'DON',
				level: 22,
				upgrades: 2,
				durationMs: 1_300_000,
				timerMs: 1_920_000,
				completedAt: '2026-12-06T21:00:00.000Z',
				members: [
					{
						displayName: 'Thrall',
						className: 'Warrior',
						specName: 'Protection',
						role: 'tank',
						realmName: 'Tarren Mill',
						href: '/character/eu/tarren-mill/thrall'
					}
				]
			}
		]);
	});

	it('drops a character hidden after the runs were cached, at once', async () => {
		const jaina = { ...thrall, name: 'jaina', displayName: 'Jaina' };
		db.topRunsSince.mockResolvedValue([
			{
				id: 7,
				dungeonId: 586,
				level: 22,
				durationMs: 1_300_000,
				completedAt: new Date('2026-12-06T21:00:00Z'),
				members: [thrall, jaina]
			}
		]);
		const first = await loadWeekSummary('eu', NOW);
		expect(first.topRuns?.[0].members.map((m) => m.displayName)).toEqual(['Thrall', 'Jaina']);

		profiles.hiddenAmong.mockResolvedValue(new Set(['eu:tarren-mill:jaina']));
		const second = await loadWeekSummary('eu', NOW);
		expect(second.topRuns?.[0].members.map((m) => m.displayName)).toEqual(['Thrall']);
		expect(db.topRunsSince).toHaveBeenCalledTimes(1);
		expect(profiles.hiddenAmong).toHaveBeenLastCalledWith([
			{ region: 'eu', realm: 'tarren-mill', name: 'thrall' },
			{ region: 'eu', realm: 'tarren-mill', name: 'jaina' }
		]);
	});

	it('shows no runs when the hidden lookup fails', async () => {
		db.topRunsSince.mockResolvedValue([
			{
				id: 7,
				dungeonId: 586,
				level: 22,
				durationMs: 1_300_000,
				completedAt: new Date('2026-12-06T21:00:00Z'),
				members: [thrall]
			}
		]);
		profiles.hiddenAmong.mockRejectedValue(new Error('db down'));
		expect((await loadWeekSummary('eu', NOW)).topRuns).toBeNull();
	});

	it('lists the next reset in every region', async () => {
		db.topRunsSince.mockResolvedValue([]);
		const week = await loadWeekSummary('eu', NOW);
		expect(week.resets).toEqual([
			{ region: 'us', at: '2026-12-08T15:00:00.000Z' },
			{ region: 'eu', at: '2026-12-09T04:00:00.000Z' },
			{ region: 'kr', at: '2026-12-09T23:00:00.000Z' },
			{ region: 'tw', at: '2026-12-09T23:00:00.000Z' }
		]);
	});

	it('still shows the rest when the database or Raider.IO fails', async () => {
		db.topRunsSince.mockRejectedValue(new Error('db down'));
		rio.getWeekAffixes.mockResolvedValue(null);
		const week = await loadWeekSummary('eu', NOW);
		expect(week.topRuns).toBeNull();
		expect(week.affixes).toBeNull();
		expect(week.title).toBeNull();
		expect(week.resets).toHaveLength(4);
	});
});
