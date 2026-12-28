import { describe, expect, it } from 'vitest';
import type { AfterNavigate } from '$app/navigation';
import { isNewPageview } from '../pageview';

const at = (path: string) => ({ url: new URL(`https://example.test${path}`) });

function navigation(
	type: AfterNavigate['type'],
	from: string | null,
	to: string | null
): Pick<AfterNavigate, 'type' | 'from' | 'to'> {
	return {
		type,
		from: from ? at(from) : null,
		to: to ? at(to) : null
	} as Pick<AfterNavigate, 'type' | 'from' | 'to'>;
}

describe('isNewPageview', () => {
	it('counts the first page of a visit', () => {
		expect(isNewPageview(navigation('enter', null, '/raid/logs=abc'))).toBe(true);
	});

	it('counts a link to another page', () => {
		expect(isNewPageview(navigation('link', '/', '/week'))).toBe(true);
	});

	it('counts going back to another page', () => {
		expect(isNewPageview(navigation('popstate', '/week', '/'))).toBe(true);
	});

	it('does not count a query-string change on the same page', () => {
		expect(
			isNewPageview(navigation('goto', '/raid/logs=abc?fight=1', '/raid/logs=abc?fight=2'))
		).toBe(false);
		expect(
			isNewPageview(navigation('goto', '/rating-calculator', '/rating-calculator?reset=1'))
		).toBe(false);
	});
});
