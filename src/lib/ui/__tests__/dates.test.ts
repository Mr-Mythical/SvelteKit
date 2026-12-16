import { describe, expect, it } from 'vitest';
import { longDate, monthName, shortDate } from '../dates';

const AT = Date.UTC(2026, 10, 12, 23, 30);

describe('site dates', () => {
	it('writes the day before the month', () => {
		expect(shortDate(AT)).toBe('12 Nov');
		expect(longDate(AT)).toBe('Thu 12 Nov');
		expect(monthName(AT)).toBe('Nov');
	});

	it('takes ISO strings and Date objects', () => {
		expect(shortDate(new Date(AT).toISOString())).toBe('12 Nov');
		expect(shortDate(new Date(AT))).toBe('12 Nov');
	});

	it('uses the time zone it is given', () => {
		expect(shortDate(AT, 'Asia/Tokyo')).toBe('13 Nov');
	});
});
