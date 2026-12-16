import { describe, expect, it } from 'vitest';
import realmsData from '$lib/types/realms.json';
import { isRealmSlug, realmSlug } from '$lib/realm';

describe('realmSlug', () => {
	it('lowercases, hyphenates spaces and drops apostrophes', () => {
		expect(realmSlug("  Mal'Ganis ")).toBe('malganis');
		expect(realmSlug('Tarren Mill')).toBe('tarren-mill');
		expect(realmSlug('Chants éternels')).toBe('chants-éternels');
	});
});

describe('isRealmSlug', () => {
	it('accepts every slug in the realm list, accented ones included', () => {
		const lists = realmsData as Record<string, { value: string }[]>;
		for (const list of Object.values(lists)) {
			for (const realm of list) expect(isRealmSlug(realm.value), realm.value).toBe(true);
		}
		expect(isRealmSlug('la-croisade-écarlate')).toBe(true);
	});

	it('rejects spaces, punctuation, empty and over-long text', () => {
		expect(isRealmSlug('dra enor')).toBe(false);
		expect(isRealmSlug("mal'ganis")).toBe(false);
		expect(isRealmSlug('a/b')).toBe(false);
		expect(isRealmSlug('')).toBe(false);
		expect(isRealmSlug('a'.repeat(65))).toBe(false);
	});
});
