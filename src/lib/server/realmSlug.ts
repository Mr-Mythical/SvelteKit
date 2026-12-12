/**
 * Realm slugs from other spellings. Links from the addons carry the realm as
 * the game spells it, squashed ("tarrenmill", "aggraportugues"), since the
 * game drops the spaces Blizzard's slugs turn into hyphens. Every other part
 * of the site works with slugs, so a squashed realm is turned into its slug
 * here, and the character page redirects to its usual address.
 */
import realmsData from '$lib/types/realms.json';
import { SEARCH_REGIONS, squash, type SearchRegion } from '$lib/calculations/siteSearch';

type RealmLists = Record<SearchRegion, { value: string; label: string }[]>;

const slugs = new Set<string>();
const bySquashed = new Map<string, string>();
for (const region of SEARCH_REGIONS) {
	for (const realm of (realmsData as RealmLists)[region] ?? []) {
		slugs.add(`${region}:${realm.value}`);
		for (const spelling of [realm.label, realm.value]) {
			const key = `${region}:${squash(spelling)}`;
			if (!bySquashed.has(key)) bySquashed.set(key, realm.value);
		}
	}
}

/**
 * The slug of a realm in a region, from its slug, its name or the name
 * squashed. A realm the list doesn't know comes back as given.
 */
export function canonicalRealmSlug(region: string, realm: string): string {
	if (slugs.has(`${region}:${realm}`)) return realm;
	return bySquashed.get(`${region}:${squash(realm)}`) ?? realm;
}
