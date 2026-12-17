import { describe, expect, it } from 'vitest';
import { escapeLike } from '../siteSearch';

describe('escapeLike', () => {
	it('escapes the LIKE wildcards so they match literally', () => {
		expect(escapeLike('100%')).toBe('100\\%');
		expect(escapeLike('a_b')).toBe('a\\_b');
	});

	it('escapes the backslash, the escape character itself', () => {
		expect(escapeLike('a\\b')).toBe('a\\\\b');
		expect(escapeLike('\\%')).toBe('\\\\\\%');
	});

	it('leaves other text, accented letters included, as it is', () => {
		expect(escapeLike('Zephyrine')).toBe('Zephyrine');
		expect(escapeLike('chants-éternels')).toBe('chants-éternels');
		expect(escapeLike('')).toBe('');
	});
});
