/**
 * What a query typed into the site search names. Pure, so it is tested without
 * a database; src/lib/server/siteSearch.ts looks the names up.
 *
 * Understands
 * - links to a character or guild on this site, Raider.IO, the Armory or
 *   Warcraft Logs, a bare "eu/tarren-mill/thrall", and saved team links;
 * - "Thrall-TarrenMill" as the game copies names, "Thrall Tarren Mill",
 *   "Thrall, Tarren Mill", "Thrall @ Tarren Mill", and a guild name followed
 *   by its realm;
 * - a region before or after the rest, as "eu" or "(EU)".
 */
import { parseTeamCode } from './savedTeam';
import { REGIONS, isRegion, type Region } from './regions';

export const SEARCH_REGIONS = REGIONS;
export type SearchRegion = Region;

/** Longest query worth reading; links can be longer and are checked first. */
export const SEARCH_MAX_LENGTH = 80;
const LINK_MAX_LENGTH = 400;

export interface RealmEntry {
	region: SearchRegion;
	slug: string;
	name: string;
	/** squash(name), e.g. "tarrenmill". */
	key: string;
}

export interface RealmIndex {
	all: RealmEntry[];
	byKey: Map<string, RealmEntry[]>;
}

export interface LinkTarget {
	kind: 'character' | 'guild';
	region: SearchRegion;
	/** Realm slug as the link has it, lowercased. */
	realm: string;
	/** Character name, or the guild's name or slug, decoded. */
	name: string;
}

export interface TextQuery {
	/** The query without its region: a character or guild name, maybe with a realm. */
	whole: string;
	/** The name once a realm is taken off; the same as `whole` when no realm was found. */
	name: string;
	region: SearchRegion | null;
	/** Realms the query names, preferred region first; empty when it names none. */
	realms: RealmEntry[];
	/** True when the realm was typed in full, false when it may still be being typed. */
	realmExact: boolean;
}

/** One row in the search results; also what /api/search returns. */
export interface SearchResult {
	type: 'character' | 'guild' | 'team';
	name: string;
	href: string;
	realmName: string | null;
	region: string | null;
	className: string | null;
	score: number | null;
	/** Players in a saved team. */
	members: number | null;
	/** Not seen on the site yet: its page looks it up on Battle.net when opened. */
	lookup: boolean;
}

export interface SearchResponse {
	results: SearchResult[];
}

export type SearchQuery =
	| { type: 'link'; target: LinkTarget }
	| { type: 'team'; code: string }
	| { type: 'text'; query: TextQuery };

const LINK = /(?:^|\/)(characters?|guilds?)\/(us|eu|kr|tw)\/([^/?#\s]+)\/([^/?#\s]+)/i;
const BARE_PATH = /^(us|eu|kr|tw)\/([^/?#\s]+)\/([^/?#\s]+)\/?$/i;
const REGION_TOKEN = /^[([]?(us|eu|kr|tw)[)\]]?$/i;
const CHARACTER_NAME = /^\p{L}{2,12}$/u;
/** Explicit name/realm separators: "@", ",", "/" or a spaced dash. */
const SEPARATOR = /^(.+?)\s*(?:@|,|\/|\s-\s)\s*(.+)$/;
const MAX_REALM_MATCHES = 4;

/** Lowercase letters and digits with accents dropped: "Kel'Thuzad" -> "kelthuzad". */
export function squash(text: string): string {
	return text
		.normalize('NFD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]/gu, '');
}

export function isCharacterName(name: string): boolean {
	return CHARACTER_NAME.test(name);
}

export function isSearchRegion(value: unknown): value is SearchRegion {
	return isRegion(value);
}

export function buildRealmIndex(
	lists: Record<SearchRegion, { value: string; label: string }[]>
): RealmIndex {
	const all: RealmEntry[] = [];
	const byKey = new Map<string, RealmEntry[]>();
	for (const region of SEARCH_REGIONS) {
		for (const realm of lists[region] ?? []) {
			const entry = { region, slug: realm.value, name: realm.label, key: squash(realm.label) };
			all.push(entry);
			byKey.set(entry.key, [...(byKey.get(entry.key) ?? []), entry]);
		}
	}
	return { all, byKey };
}

function decode(part: string): string {
	try {
		return decodeURIComponent(part);
	} catch {
		return part;
	}
}

function regionRank(region: SearchRegion, preferred: SearchRegion | null): number {
	return region === preferred ? -1 : SEARCH_REGIONS.indexOf(region);
}

function byRegion(preferred: SearchRegion | null) {
	return (a: RealmEntry, b: RealmEntry) =>
		regionRank(a.region, preferred) - regionRank(b.region, preferred);
}

/** Realms named exactly by `text`, in `region` when given. */
function exactRealms(
	text: string,
	region: SearchRegion | null,
	index: RealmIndex,
	preferred: SearchRegion | null
): RealmEntry[] {
	const found = index.byKey.get(squash(text)) ?? [];
	return found.filter((r) => !region || r.region === region).sort(byRegion(preferred));
}

/** Realms whose name starts with `text`: shortest names first, then by region. */
function realmsStartingWith(
	text: string,
	region: SearchRegion | null,
	index: RealmIndex,
	preferred: SearchRegion | null
): RealmEntry[] {
	const prefix = squash(text);
	if (prefix.length < 2) return [];
	const order = byRegion(preferred);
	return index.all
		.filter((r) => (!region || r.region === region) && r.key.startsWith(prefix))
		.sort((a, b) => a.key.length - b.key.length || a.key.localeCompare(b.key) || order(a, b))
		.slice(0, MAX_REALM_MATCHES);
}

function withRealm(
	whole: string,
	name: string,
	realmText: string,
	region: SearchRegion | null,
	index: RealmIndex,
	preferred: SearchRegion | null
): TextQuery | null {
	const exact = exactRealms(realmText, region, index, preferred);
	if (exact.length) return { whole, name, region, realms: exact, realmExact: true };
	const started = realmsStartingWith(realmText, region, index, preferred);
	if (started.length) return { whole, name, region, realms: started, realmExact: false };
	return null;
}

/**
 * Reads a search query. `preferred` puts that region's realm first when a
 * realm name exists in several regions. Null when there is nothing to search.
 */
export function parseSearch(
	input: string,
	index: RealmIndex,
	preferred: SearchRegion | null = null
): SearchQuery | null {
	const raw = input.normalize('NFC').trim();
	if (raw.length < 2 || raw.length > LINK_MAX_LENGTH) return null;

	if (/\/t\/[a-z0-9]+/i.test(raw)) {
		const code = parseTeamCode(raw);
		if (code) return { type: 'team', code };
	}
	const link = raw.match(LINK);
	if (link) {
		return {
			type: 'link',
			target: {
				kind: link[1].toLowerCase().startsWith('guild') ? 'guild' : 'character',
				region: link[2].toLowerCase() as SearchRegion,
				realm: decode(link[3]).toLowerCase(),
				name: decode(link[4])
			}
		};
	}
	const bare = raw.match(BARE_PATH);
	if (bare) {
		return {
			type: 'link',
			target: {
				kind: 'character',
				region: bare[1].toLowerCase() as SearchRegion,
				realm: decode(bare[2]).toLowerCase(),
				name: decode(bare[3])
			}
		};
	}

	const tokens = raw.slice(0, SEARCH_MAX_LENGTH).replace(/\s+/g, ' ').trim().split(' ');
	let region: SearchRegion | null = null;
	const regionAt = (i: number) => tokens[i]?.match(REGION_TOKEN)?.[1].toLowerCase();
	if (tokens.length > 1 && regionAt(tokens.length - 1)) {
		region = regionAt(tokens.length - 1) as SearchRegion;
		tokens.pop();
	} else if (tokens.length > 1 && regionAt(0)) {
		region = regionAt(0) as SearchRegion;
		tokens.shift();
	}
	// A trailing separator means the realm is still to come: "Thrall-".
	const whole = tokens.join(' ').replace(/[\s,@/-]+$/u, '');
	if (whole.length < 2) return null;
	const plain: TextQuery = { whole, name: whole, region, realms: [], realmExact: false };
	const text = (query: TextQuery | null): SearchQuery => ({ type: 'text', query: query ?? plain });

	// "Thrall, Tarren Mill", "Thrall @ Tarren Mill", "Pugs Anonymous - Tarren Mill".
	const separated = whole.match(SEPARATOR);
	if (separated) {
		return text(withRealm(whole, separated[1], separated[2], region, index, preferred));
	}

	// "Thrall-TarrenMill" as the game copies it, or "thrall-tarren-mill". A guild
	// slug like "pugs-anonymous" names no realm here and goes on to the checks
	// below, so "pugs-anonymous tarren mill" still finds the realm at the end.
	const hyphen = tokens[0].indexOf('-');
	if (hyphen > 0 && isCharacterName(tokens[0].slice(0, hyphen))) {
		const realmText = [tokens[0].slice(hyphen + 1), ...tokens.slice(1)].join(' ');
		const query = withRealm(whole, tokens[0].slice(0, hyphen), realmText, region, index, preferred);
		if (query) return text(query);
	}

	// "Thrall Tarren Mill" or "Pugs Anonymous Tarren Mill": the longest run of
	// words at the end that names a realm.
	for (let k = 1; k < tokens.length; k++) {
		const realms = exactRealms(tokens.slice(k).join(' '), region, index, preferred);
		if (realms.length) {
			return text({ whole, name: tokens.slice(0, k).join(' '), region, realms, realmExact: true });
		}
	}

	// "Thrall Tarr": a character name and the start of a realm.
	if (tokens.length > 1 && isCharacterName(tokens[0])) {
		const realms = realmsStartingWith(tokens.slice(1).join(' '), region, index, preferred);
		if (realms.length) {
			return text({ whole, name: tokens[0], region, realms, realmExact: false });
		}
	}
	return text(null);
}

/** Slug a typed guild name the way guild links spell it: "Pugs Anonymous" -> "pugs-anonymous". */
export function guildSlug(name: string): string {
	return name.trim().toLowerCase().replace(/\s+/g, '-');
}

/** "pugs-anonymous" or "pugs anonymous" -> "Pugs Anonymous", for names only known from a link. */
export function titleCase(name: string): string {
	return name
		.replace(/-/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/(^|\s)(\p{L})/gu, (_, space: string, letter: string) => space + letter.toUpperCase());
}

/** Taiwan, Hong Kong and Macau play on the TW realms (as regionForVisitor in mythicWeek has it). */
const TW_ZONES: ReadonlySet<string> = new Set([
	'Asia/Taipei',
	'Asia/Hong_Kong',
	'Hongkong',
	'Asia/Macau',
	'Asia/Macao'
]);

/**
 * Zones of the countries outside Europe and Africa whose players mostly use
 * the EU realms: the EU_ELSEWHERE list in mythicWeek's regionForVisitor.
 */
const EU_ASIA_ZONES: ReadonlySet<string> = new Set([
	// United Arab Emirates, Armenia, Azerbaijan, Bahrain
	'Asia/Dubai',
	'Asia/Yerevan',
	'Asia/Baku',
	'Asia/Bahrain',
	// Cyprus
	'Asia/Nicosia',
	'Asia/Famagusta',
	// Georgia, Israel, Iraq, Jordan, Kuwait
	'Asia/Tbilisi',
	'Asia/Jerusalem',
	'Asia/Tel_Aviv',
	'Israel',
	'Asia/Baghdad',
	'Asia/Amman',
	'Asia/Kuwait',
	// Kazakhstan
	'Asia/Almaty',
	'Asia/Qostanay',
	'Asia/Aqtobe',
	'Asia/Aqtau',
	'Asia/Atyrau',
	'Asia/Oral',
	'Asia/Qyzylorda',
	// Lebanon, Oman, Palestine, Qatar, Saudi Arabia, Turkey
	'Asia/Beirut',
	'Asia/Muscat',
	'Asia/Gaza',
	'Asia/Hebron',
	'Asia/Qatar',
	'Asia/Riyadh',
	'Asia/Istanbul',
	'Turkey'
]);

/**
 * The region a visitor most likely plays in, from their time zone. Oceanic
 * realms are in the US region. Null when the zone says nothing useful.
 */
export function regionForTimeZone(timeZone: string | undefined): SearchRegion | null {
	if (!timeZone) return null;
	if (timeZone === 'Asia/Seoul') return 'kr';
	if (TW_ZONES.has(timeZone)) return 'tw';
	if (/^(Europe|Africa)\//.test(timeZone)) return 'eu';
	if (/^Atlantic\/(Azores|Canary|Faroe|Madeira|Reykjavik)$/.test(timeZone)) return 'eu';
	if (EU_ASIA_ZONES.has(timeZone)) return 'eu';
	if (/^(America|US|Canada|Pacific|Australia)\//.test(timeZone)) return 'us';
	return null;
}
