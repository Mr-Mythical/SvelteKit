import { describe, expect, it } from 'vitest';
import { parsePositiveId } from '../positiveId';

describe('parsePositiveId', () => {
	it('reads a plain positive whole number', () => {
		expect(parsePositiveId('3009')).toBe(3009);
		expect(parsePositiveId('5')).toBe(5);
		expect(parsePositiveId('007')).toBe(7);
	});

	it('refuses everything else', () => {
		for (const raw of [
			null,
			undefined,
			'',
			'0',
			'-1',
			'abc',
			'12abc',
			'1.5',
			'1e3',
			' 1',
			'0x10',
			'1234567890'
		]) {
			expect(parsePositiveId(raw), String(raw)).toBeNull();
		}
	});
});
