import { describe, expect, it } from 'vitest';
import { hasCronSecret, secretsMatch } from '../cronAuth';

function requestWith(authorization?: string): Request {
	const headers = new Headers();
	if (authorization !== undefined) headers.set('authorization', authorization);
	return new Request('https://example.test/api/collect', { headers });
}

describe('hasCronSecret', () => {
	it('accepts the secret after a Bearer prefix, in any case', () => {
		expect(hasCronSecret(requestWith('Bearer s3cret'), 's3cret')).toBe(true);
		expect(hasCronSecret(requestWith('bearer s3cret'), 's3cret')).toBe(true);
	});

	it('stays closed when the secret is unset', () => {
		// Headers trim trailing spaces, so 'Bearer ' arrives as 'Bearer'.
		expect(hasCronSecret(requestWith('Bearer '), '')).toBe(false);
		expect(hasCronSecret(requestWith(), '')).toBe(false);
	});

	it('refuses a missing header', () => {
		expect(hasCronSecret(requestWith(), 's3cret')).toBe(false);
	});

	it('refuses the bare secret without the Bearer prefix', () => {
		expect(hasCronSecret(requestWith('s3cret'), 's3cret')).toBe(false);
	});

	it('refuses a wrong secret of the same length', () => {
		expect(hasCronSecret(requestWith('Bearer s3creT'), 's3cret')).toBe(false);
	});

	it('refuses a secret that is one character short or long', () => {
		expect(hasCronSecret(requestWith('Bearer s3cre'), 's3cret')).toBe(false);
		expect(hasCronSecret(requestWith('Bearer s3cretX'), 's3cret')).toBe(false);
	});
});

describe('secretsMatch', () => {
	it('matches equal strings', () => {
		expect(secretsMatch('abc', 'abc')).toBe(true);
	});

	it('refuses strings of different lengths, in either order', () => {
		expect(secretsMatch('abc', 'abcd')).toBe(false);
		expect(secretsMatch('abcd', 'abc')).toBe(false);
		expect(secretsMatch('', 'x')).toBe(false);
	});

	it('refuses strings of equal length that differ', () => {
		expect(secretsMatch('abc', 'abd')).toBe(false);
	});
});
