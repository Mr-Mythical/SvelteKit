import { describe, expect, it } from 'vitest';
import { longDate, monthName, regionTimeZone, shortDate } from '../dates';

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

	it("writes a region's dates in that region's own zone", () => {
		// The KR and TW reset, 23:00 UTC on Wednesday, is Thursday there.
		const krReset = Date.UTC(2026, 11, 2, 23);
		expect(longDate(krReset, regionTimeZone('kr'))).toBe('Thu 3 Dec');
		expect(longDate(krReset, regionTimeZone('TW'))).toBe('Thu 3 Dec');
		expect(longDate(Date.UTC(2026, 11, 2, 4), regionTimeZone('eu'))).toBe('Wed 2 Dec');
		expect(longDate(Date.UTC(2026, 11, 1, 15), regionTimeZone('us'))).toBe('Tue 1 Dec');
		expect(regionTimeZone('xx')).toBe('UTC');
	});
});
