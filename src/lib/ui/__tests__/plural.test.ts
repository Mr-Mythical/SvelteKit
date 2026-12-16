import { describe, expect, it } from 'vitest';
import { plural } from '../plural';

describe('plural', () => {
	it('uses the singular only for exactly one', () => {
		expect(plural(1, 'death')).toBe('1 death');
		expect(plural(0, 'death')).toBe('0 deaths');
		expect(plural(2, 'kill')).toBe('2 kills');
	});

	it('takes an irregular plural', () => {
		expect(plural(3, 'boss', 'bosses')).toBe('3 bosses');
	});
});
