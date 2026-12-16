import { describe, expect, it } from 'vitest';
import { serializeJsonLd } from '../jsonLd';

describe('serializeJsonLd', () => {
	it('escapes characters that could end an HTML script element', () => {
		const text = serializeJsonLd({ name: '</script><img src=x onerror=alert(1)> & co' });
		expect(text).not.toMatch(/[<>&]/);
		expect(text).toContain('\\u003c/script');
	});

	it('parses back to the same value', () => {
		const value = { name: '</script>', note: 'a & b > c', lines: 'one\u2028two\u2029three', n: 3 };
		const text = serializeJsonLd(value);
		expect(text).not.toContain('\u2028');
		expect(text).not.toContain('\u2029');
		expect(JSON.parse(text)).toEqual(value);
	});

	it('writes null for a value JSON cannot hold', () => {
		expect(serializeJsonLd(undefined)).toBe('null');
	});
});
