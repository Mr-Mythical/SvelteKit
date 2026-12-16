import { describe, expect, it } from 'vitest';
import { weekRunsFrom } from '../raiderioCharacter';

describe('weekRunsFrom', () => {
	it('turns Raider.IO weekly runs into week runs', () => {
		expect(
			weekRunsFrom([
				{
					dungeon: 'Test Dungeon',
					short_name: 'TD',
					mythic_level: 12,
					num_keystone_upgrades: 2,
					completed_at: '2026-12-15T20:00:00.000Z'
				}
			])
		).toEqual([
			{
				dungeon: 'Test Dungeon',
				shortName: 'TD',
				level: 12,
				upgrades: 2,
				completedAt: '2026-12-15T20:00:00.000Z'
			}
		]);
	});

	it('fills in a missing short name and upgrade count', () => {
		const [run] = weekRunsFrom([
			{ dungeon: 'Other Dungeon', mythic_level: 0, completed_at: '2026-12-15T21:00:00.000Z' }
		]);
		expect(run).toMatchObject({ shortName: 'Other Dungeon', level: 0, upgrades: 0 });
	});

	it('leaves out runs without a dungeon, a time or a numeric level', () => {
		expect(
			weekRunsFrom([
				{ mythic_level: 10, completed_at: '2026-12-15T20:00:00.000Z' },
				{ dungeon: 'Test Dungeon', mythic_level: 10 },
				{ dungeon: 'Test Dungeon', completed_at: '2026-12-15T20:00:00.000Z' }
			])
		).toEqual([]);
	});

	it('gives no runs when Raider.IO sent none', () => {
		expect(weekRunsFrom(undefined)).toEqual([]);
		expect(weekRunsFrom([])).toEqual([]);
	});
});
