import { describe, expect, it } from 'vitest';
import type { Player, Series } from '$lib/types/apiTypes';
import type { BossAbilityGroup } from '$lib/ui/abilityMetadata';
import {
	bucketByIndex,
	buildChartSeries,
	enabledBossAbilityIds,
	extractSeriesTimeline,
	getSpecAbilityName,
	healerIconOffsets,
	indexBossAbilityGroups,
	pickTimelineSeries,
	toggleHiddenHealer,
	toggleHiddenLabel
} from '../damageChartSeries';

function series(overrides: Partial<Series>): Series {
	return {
		name: 'Series',
		id: 1,
		type: 'line',
		pointStart: 1_000_000,
		pointInterval: 1000,
		data: [],
		...overrides
	};
}

function healer(overrides: Partial<Player>): Player {
	return {
		name: 'Healer',
		id: 1,
		guid: 100,
		type: 'Priest',
		server: 'Testrealm',
		icon: '',
		specs: [],
		minItemLevel: 0,
		maxItemLevel: 0,
		potionUse: 0,
		healthstoneUse: 0,
		combatantInfo: [],
		...overrides
	};
}

const noAverages = { heroic: new Map<number, number>(), mythic: new Map<number, number>() };

describe('damage chart series', () => {
	it('returns an empty timeline for a missing series instead of throwing', () => {
		expect(extractSeriesTimeline(undefined)).toEqual({ timestamps: [], values: [] });
		expect(pickTimelineSeries([], [])).toBeUndefined();
	});

	it('takes the x axis from healing when a pull has no damage series', () => {
		const healing = [series({ name: 'Total', data: [5, 6, 7], pointInterval: 2000 })];
		const result = buildChartSeries({
			damageEvents: [],
			healingEvents: healing,
			allHealers: [],
			averageBySecond: noAverages
		});

		expect(result.labels).toEqual(['0.0', '2.0', '4.0']);
		expect(result.damageTakenData).toEqual([]);
		expect(result.effectiveHealingData).toEqual([5, 6, 7]);
	});

	it('lines up world averages by whole second', () => {
		const result = buildChartSeries({
			damageEvents: [series({ data: [1, 2, 3] })],
			healingEvents: [],
			allHealers: [],
			averageBySecond: { heroic: new Map([[1, 50]]), mythic: new Map() }
		});
		expect(result.averageDamageByDifficulty.heroic).toEqual([Number.NaN, 50, Number.NaN]);
	});

	it('labels each healer line with the healer and keeps their actor id', () => {
		const result = buildChartSeries({
			damageEvents: [series({ data: [1, 2] })],
			healingEvents: [
				series({ name: 'Brightmend', guid: 100, data: [3, 4] }),
				series({ name: 'Not a healer', guid: 999, data: [9, 9] })
			],
			allHealers: [healer({ name: 'Brightmend', id: 7, guid: 100 })],
			averageBySecond: noAverages
		});

		expect(result.healingSeries).toHaveLength(1);
		expect(result.healingSeries[0]).toMatchObject({ label: 'Brightmend', sourceId: 7 });
		// Summed over every series when there is no Total.
		expect(result.effectiveHealingData).toEqual([12, 13]);
	});

	it('hides and shows a healer by actor id', () => {
		const empty = new Set<number>();
		const hidden = toggleHiddenHealer(empty, 7, true);
		expect([...hidden]).toEqual([7]);
		expect([...toggleHiddenHealer(hidden, 7, false)]).toEqual([]);
		// Clicking a line that is not a healer leaves the set as it is.
		expect(toggleHiddenHealer(hidden, undefined, true)).toBe(hidden);
	});

	it('looks up healer cooldown names', () => {
		expect(getSpecAbilityName(740)).toBe('Tranquility');
		expect(getSpecAbilityName(-1)).toBeNull();
	});

	it('gives each healer their own icon row, sorted by name', () => {
		const offsets = healerIconOffsets([
			healer({ name: 'Zephyrine', id: 2 }),
			healer({ name: 'Ashbloom', id: 3 })
		]);
		expect(offsets.get(3)).toBe(20);
		expect(offsets.get(2)).toBe(50);
	});

	it('hides and shows a non-healer line by label', () => {
		const hidden = toggleHiddenLabel(new Set(), 'Damage Taken');
		expect([...hidden]).toEqual(['Damage Taken']);
		expect([...toggleHiddenLabel(hidden, 'Damage Taken')]).toEqual([]);
	});

	it('groups events by the chart point they fall on', () => {
		const buckets = bucketByIndex(
			[{ timestamp: 1000 }, { timestamp: 1400 }, { timestamp: 3000 }],
			(timestamp) => Math.round(timestamp / 1000)
		);
		expect(buckets.get(1)).toHaveLength(2);
		expect(buckets.get(3)).toHaveLength(1);
		expect(buckets.has(2)).toBe(false);
	});

	it('maps boss ability ids to groups and lists the ticked ones', () => {
		const group = (key: string, ids: number[]): BossAbilityGroup => ({
			key,
			name: key,
			primaryId: ids[0],
			ids,
			defaultVisible: true
		});
		const groups = [group('slam', [1, 2]), group('wave', [2, 3])];

		const byId = indexBossAbilityGroups(groups);
		expect(byId.get(2)?.key).toBe('slam');
		expect(byId.get(3)?.key).toBe('wave');

		expect([...enabledBossAbilityIds(groups, { slam: false, wave: true })]).toEqual([2, 3]);
		expect([...enabledBossAbilityIds(groups, {})]).toEqual([]);
	});
});
