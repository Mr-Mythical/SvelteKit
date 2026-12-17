import { describe, expect, it } from 'vitest';
import { isNavActive } from '$lib/data/siteNav';

describe('isNavActive', () => {
	it('marks a page and its own sub-pages', () => {
		expect(isNavActive('/gearing', '/gearing')).toBe(true);
		expect(isNavActive('/gearing', '/gearing/anything')).toBe(true);
		expect(isNavActive('/week', '/week')).toBe(true);
	});

	it('does not mark a page whose path only starts with the same letters', () => {
		expect(isNavActive('/gearing', '/gearing-old')).toBe(false);
		expect(isNavActive('/team', '/teams')).toBe(false);
		expect(isNavActive('/week', '/')).toBe(false);
	});

	it('keeps the log visualizer and boss guides apart, though both live under /raid', () => {
		expect(isNavActive('/raid', '/raid')).toBe(true);
		expect(isNavActive('/raid', '/raid/logs=AbCd1234')).toBe(true);
		expect(isNavActive('/raid', '/raid/boss')).toBe(false);
		expect(isNavActive('/raid', '/raid/boss/ulatek')).toBe(false);
		expect(isNavActive('/raid/boss', '/raid/boss')).toBe(true);
		expect(isNavActive('/raid/boss', '/raid/boss/ulatek/mythic')).toBe(true);
		expect(isNavActive('/raid/boss', '/raid')).toBe(false);
	});

	it('marks the team planner on a saved team page', () => {
		expect(isNavActive('/team', '/team')).toBe(true);
		expect(isNavActive('/team', '/t/abc123')).toBe(true);
		expect(isNavActive('/team', '/teapot')).toBe(false);
		expect(isNavActive('/rating-calculator', '/t/abc123')).toBe(false);
	});
});
