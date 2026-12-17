import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

const captured = vi.hoisted(() => ({ where: null as unknown, limit: null as number | null }));
const rows = vi.hoisted(() => ({ value: [] as unknown[] }));

vi.mock('$lib/db', () => {
	const chain = {
		select: () => chain,
		from: () => chain,
		where: (where: unknown) => {
			captured.where = where;
			return chain;
		},
		orderBy: () => chain,
		limit: async (n: number) => {
			captured.limit = n;
			return rows.value;
		}
	};
	return { getRaidDb: () => chain };
});

import { bestPerPlayer, getTopPlayers, type PerformanceRow } from '../topPlayers';

const row = (over: Partial<PerformanceRow>): PerformanceRow => ({
	id: 1,
	region: 'us',
	player_name: 'Examplename',
	spec_icon: 'Paladin-Holy',
	dps: 0,
	hps: 0,
	damage_done: 0,
	healing_done: 0,
	report_code: 'abc',
	fight_id: 3,
	is_kill: true,
	death_count: 0,
	...over
});

function whereSql(): { sql: string; params: unknown[] } {
	return new PgDialect().sqlToQuery(captured.where as SQL);
}

beforeEach(() => {
	captured.where = null;
	captured.limit = null;
	rows.value = [];
});

describe('getTopPlayers', () => {
	it('filters tanks and healers by spec in SQL and bounds every role', async () => {
		for (const role of ['tank', 'healer', 'dps'] as const) {
			await getTopPlayers({
				encounterId: 1,
				difficulty: 5,
				fightFilter: null,
				role,
				metric: 'dps'
			});
			expect(captured.limit).toBe(2000);
			const { sql, params } = whereSql();
			expect(sql).toContain('split_part');
			expect(sql).toContain('"player_name" is not null');
			if (role === 'tank') expect(params).toEqual(expect.arrayContaining(['blood', 'vengeance']));
			if (role === 'healer') expect(params).toEqual(expect.arrayContaining(['holy', 'mistweaver']));
			if (role === 'dps') expect(sql).toContain('not in');
		}
	});

	it('reads kills_wipes as every fight, as /api/spec-statistics does', async () => {
		await getTopPlayers({
			encounterId: 1,
			difficulty: null,
			fightFilter: 'kills_wipes',
			role: 'healer',
			metric: 'hps'
		});
		expect(whereSql().sql).not.toContain('is_kill');

		await getTopPlayers({
			encounterId: 1,
			difficulty: null,
			fightFilter: 'kills_all',
			role: 'healer',
			metric: 'hps'
		});
		expect(whereSql().sql).toContain('is_kill');
	});
});

describe('bestPerPlayer', () => {
	it('keeps same-named players in different regions apart', () => {
		const best = bestPerPlayer(
			[
				row({ id: 1, region: 'us', hps: 900 }),
				row({ id: 2, region: 'eu', hps: 800 }),
				row({ id: 3, region: 'us', hps: 700 })
			],
			'hps'
		);
		expect(best.map((r) => r.id)).toEqual([1, 2]);
	});

	it('keeps the best row per player and spec, best first, and skips nameless rows', () => {
		const best = bestPerPlayer(
			[
				row({ id: 1, dps: 100, spec_icon: 'Mage-Fire' }),
				row({ id: 2, dps: 300, spec_icon: 'Mage-Fire' }),
				row({ id: 3, dps: 200, spec_icon: 'Mage-Frost' }),
				row({ id: 4, dps: 999, player_name: null, spec_icon: 'Mage-Fire' })
			],
			'dps'
		);
		expect(best.map((r) => r.id)).toEqual([2, 3]);
		expect(best[0].report_url).toBe('https://www.warcraftlogs.com/reports/abc#fight=3');
	});
});
