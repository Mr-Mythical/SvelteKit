import { describe, expect, it, vi } from 'vitest';
import { MAX_STATEMENT_VALUES, rowsOf, statementChunks } from '../_helpers';

vi.mock('../userDb', () => ({ getUserDb: vi.fn() }));

import { isUndefinedTable, readRealmIds } from '../playerCollection';
import { goalCharacter, mergeWeeks } from '../scoreGoals';

describe('statementChunks', () => {
	it('keeps each statement within the value limit, counting a row’s fields', () => {
		const rows = Array.from({ length: 913 }, (_, i) => ({
			region: 'eu',
			guildRealm: 'tarren-mill',
			guildSlug: 'echo',
			realm: 'tarren-mill',
			name: `member${i}`,
			displayName: `Member${i}`,
			className: 'Monk',
			level: 90,
			rank: 3
		}));
		const chunks = statementChunks(rows);
		expect(chunks.every((chunk) => chunk.length * 9 <= MAX_STATEMENT_VALUES)).toBe(true);
		expect(chunks.flat()).toEqual(rows);
		expect(chunks).toHaveLength(Math.ceil(913 / Math.floor(MAX_STATEMENT_VALUES / 9)));
	});

	it('handles no rows and very wide rows', () => {
		expect(statementChunks([])).toEqual([]);
		const wide = Object.fromEntries(
			Array.from({ length: MAX_STATEMENT_VALUES + 5 }, (_, i) => [`c${i}`, i])
		);
		expect(statementChunks([wide, wide])).toEqual([[wide], [wide]]);
	});
});

describe('rowsOf', () => {
	it('reads the rows of a raw query from either shape a driver returns', () => {
		const rows = [{ n: 1 }, { n: 2 }];
		expect(rowsOf<{ n: number }>(rows)).toEqual(rows);
		expect(rowsOf<{ n: number }>({ rows, rowCount: 2 })).toEqual(rows);
		expect(rowsOf([])).toEqual([]);
	});
});

describe('readRealmIds', () => {
	it('reads the stored crawl position, old and new shapes', () => {
		expect(readRealmIds({ ids: [1, 2, 3], board: 4 })).toEqual({ ids: [1, 2, 3], board: 4 });
		// Rows written before boards were tracked hold the bare list: board 0.
		expect(readRealmIds([5, 6])).toEqual({ ids: [5, 6], board: 0 });
	});

	it('falls back to nothing for a row it cannot read', () => {
		expect(readRealmIds(null)).toEqual({ ids: [], board: 0 });
		expect(readRealmIds({ ids: 'x', board: 1.5 })).toEqual({ ids: [], board: 0 });
	});
});

describe('isUndefinedTable', () => {
	it('finds the missing-table code on the error or on what it wraps', () => {
		expect(isUndefinedTable({ code: '42P01' })).toBe(true);
		expect(
			isUndefinedTable(Object.assign(new Error('query failed'), { cause: { code: '42P01' } }))
		).toBe(true);
	});

	it('is false for any other failure', () => {
		expect(isUndefinedTable(new Error('CONNECTION_CLOSED'))).toBe(false);
		expect(isUndefinedTable({ cause: { code: '57014' } })).toBe(false);
		expect(isUndefinedTable(null)).toBe(false);
	});
});

describe('goalCharacter', () => {
	it('keys a goal by region, realm slug and name, all lowercase', () => {
		expect(goalCharacter({ region: 'EU', realm: "Mal'Ganis", characterName: ' Tëster ' })).toEqual({
			region: 'eu',
			realm: 'malganis',
			name: 'tëster'
		});
		expect(
			goalCharacter({ region: 'eu', realm: 'Chants éternels', characterName: 'Tester' }).realm
		).toBe('chants-éternels');
	});
});

describe('mergeWeeks', () => {
	const week = (day: number, endScore: number) => ({
		weekStart: new Date(Date.UTC(2026, 11, day)),
		baselineScore: 2000,
		baselineAt: new Date(Date.UTC(2026, 11, day)),
		endScore
	});

	it('takes every week of both, the character’s row where both have one', () => {
		const merged = mergeWeeks([week(9, 2100), week(16, 2200)], [week(2, 2050), week(9, 2080)]);
		const byDay = merged
			.map((w) => [w.weekStart.getUTCDate(), w.endScore])
			.sort((a, b) => a[0] - b[0]);
		expect(byDay).toEqual([
			[2, 2050],
			[9, 2100],
			[16, 2200]
		]);
	});
});
