import { describe, expect, it } from 'vitest';
import { canonicalRealmSlug } from '../realmSlug';

describe('canonicalRealmSlug', () => {
	it('keeps a slug the realm list knows', () => {
		expect(canonicalRealmSlug('eu', 'tarren-mill')).toBe('tarren-mill');
		expect(canonicalRealmSlug('eu', 'aggra-português')).toBe('aggra-português');
	});

	it('turns a squashed spelling, as the addons send it, into the slug', () => {
		expect(canonicalRealmSlug('eu', 'tarrenmill')).toBe('tarren-mill');
		expect(canonicalRealmSlug('eu', 'aggraportugues')).toBe('aggra-português');
	});

	it('reads the realm name too', () => {
		expect(canonicalRealmSlug('eu', 'Tarren Mill')).toBe('tarren-mill');
	});

	it('only matches realms of the given region', () => {
		expect(canonicalRealmSlug('us', 'tarrenmill')).toBe('tarrenmill');
	});

	it('gives back a realm it does not know as it was given', () => {
		expect(canonicalRealmSlug('eu', 'no-such-realm')).toBe('no-such-realm');
	});
});
