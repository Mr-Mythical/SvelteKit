/**
 * Realm slugs, safe to import on both the server and the client.
 *
 * Blizzard's realm slugs are lowercase, use hyphens for spaces and drop
 * apostrophes. Seven EU realms keep their accents ("chants-éternels",
 * "la-croisade-écarlate"), so a slug check has to accept any letter, not
 * just a-z.
 */

/** The longest slug the site accepts. Real slugs are at most 26 characters. */
export const MAX_REALM_SLUG_LENGTH = 64;

/** Letters (any script), digits and hyphens. */
export const REALM_SLUG_PATTERN = /^[\p{L}\p{N}-]{1,64}$/u;

/** A realm name or slug in the slug's spelling: "Mal'Ganis" → "malganis". */
export function realmSlug(realm: string): string {
	return realm.trim().toLowerCase().replace(/\s+/g, '-').replace(/'/g, '');
}

/** True when the text has the shape of a realm slug. */
export function isRealmSlug(slug: string): boolean {
	return REALM_SLUG_PATTERN.test(slug);
}
