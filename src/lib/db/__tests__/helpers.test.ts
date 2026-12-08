import { describe, expect, it } from 'vitest';
import { MAX_STATEMENT_VALUES, rowsOf, statementChunks } from '../_helpers';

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
