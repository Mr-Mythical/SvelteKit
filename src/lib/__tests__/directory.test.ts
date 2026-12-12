import { describe, expect, it } from 'vitest';
import {
	directoryPageCount,
	directoryPageNumber,
	directoryPagePath,
	directoryRange
} from '$lib/directory';

describe('directoryPageCount', () => {
	it('fills pages of 100', () => {
		expect(directoryPageCount(5000)).toBe(50);
		expect(directoryPageCount(5001)).toBe(51);
		expect(directoryPageCount(100)).toBe(1);
		expect(directoryPageCount(101)).toBe(2);
	});

	it('keeps a first page for an empty list', () => {
		expect(directoryPageCount(0)).toBe(1);
		expect(directoryPageCount(-3)).toBe(1);
	});
});

describe('directoryPageNumber', () => {
	it('is page 1 without a number', () => {
		expect(directoryPageNumber(undefined)).toBe(1);
		expect(directoryPageNumber('')).toBe(1);
	});

	it('sends "1" to the address without a number', () => {
		expect(directoryPageNumber('1')).toBe('first');
	});

	it('reads later pages', () => {
		expect(directoryPageNumber('2')).toBe(2);
		expect(directoryPageNumber('50')).toBe(50);
	});

	it('refuses what is not a page number', () => {
		for (const value of ['0', '-1', '02', '1.5', 'abc', '2a', ' 2', '1234567']) {
			expect(directoryPageNumber(value)).toBeNull();
		}
	});
});

describe('directoryPagePath', () => {
	it('gives page 1 the bare path', () => {
		expect(directoryPagePath('/guild/all', 1)).toBe('/guild/all');
		expect(directoryPagePath('/guild/all', 7)).toBe('/guild/all/7');
	});
});

describe('directoryRange', () => {
	it('names the entries on a page', () => {
		expect(directoryRange(1, 5000)).toEqual({ from: 1, to: 100 });
		expect(directoryRange(3, 5000)).toEqual({ from: 201, to: 300 });
		expect(directoryRange(3, 245)).toEqual({ from: 201, to: 245 });
	});

	it('is empty for an empty list', () => {
		expect(directoryRange(1, 0)).toEqual({ from: 0, to: 0 });
	});
});
