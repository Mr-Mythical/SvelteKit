import { describe, expect, it } from 'vitest';
import { SEASON_DUNGEONS } from '$lib/data/season';
import { classSpecAbilities } from '$lib/types/classData';
import { dungeonCount, dungeons } from '$lib/types/dungeons';
import { realmsForRegion, type Region } from '$lib/types/realms';

describe('calculator dungeon pool', () => {
	it('is the season pool from season.ts, in the same order', () => {
		expect(dungeons.map((d) => d.value)).toEqual(SEASON_DUNGEONS.map((d) => d.name));
		expect(dungeons.map((d) => d.label)).toEqual(SEASON_DUNGEONS.map((d) => d.name));
		expect(dungeons.map((d) => d.short_name)).toEqual(SEASON_DUNGEONS.map((d) => d.shortName));
		expect(dungeonCount).toBe(SEASON_DUNGEONS.length);
	});
});

describe('realm lists', () => {
	it('are in alphabetical order, so the realm dropdowns are easy to scan', () => {
		const collator = new Intl.Collator('en', { sensitivity: 'base' });
		for (const region of ['us', 'eu', 'tw', 'kr'] as Region[]) {
			const labels = realmsForRegion(region).map((realm) => realm.label);
			expect(labels, region).toEqual([...labels].sort(collator.compare));
		}
	});
});

describe('healer cooldowns', () => {
	it('use the spell names the game uses', () => {
		const names = Object.values(classSpecAbilities).flatMap((specs) =>
			Object.values(specs).flatMap((spec) => [...spec.Major, ...spec.Minor].map((a) => a.name))
		);
		expect(names).toContain('Ultimate Penitence');
		expect(names).not.toContain('Uppies');
	});
});
