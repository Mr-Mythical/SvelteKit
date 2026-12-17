/**
 * The site search: characters and guilds by name, links pasted from other
 * sites, and saved team links. With a realm typed, a character or guild the
 * site hasn't seen yet still gets a result; its page looks it up on Battle.net.
 */
import realmsData from '$lib/types/realms.json';
import {
	buildRealmIndex,
	guildSlug,
	isCharacterName,
	parseSearch,
	titleCase,
	type LinkTarget,
	type RealmEntry,
	type SearchRegion,
	type SearchResult,
	type TextQuery
} from '$lib/calculations/siteSearch';
import { characterPath } from '$lib/calculations/characterProfile';
import { guildKeyFrom, guildPath } from '$lib/calculations/guildView';
import { teamPath } from '$lib/calculations/savedTeam';
import {
	searchCharacters,
	searchGuilds,
	type CharacterHit,
	type GuildHit
} from '$lib/db/siteSearch';
import { getGuild } from '$lib/db/guilds';
import { getSavedTeam } from '$lib/db/savedTeams';
import { isRealmSlug, realmSlug } from '$lib/realm';
import { canonicalRealmSlug } from './realmSlug';

export const MAX_CHARACTERS = 5;
export const MAX_GUILDS = 3;

type RealmLists = Record<SearchRegion, { value: string; label: string }[]>;
type RealmRef = Pick<RealmEntry, 'region' | 'slug' | 'name'>;

const realmIndex = buildRealmIndex(realmsData as RealmLists);
const realmNames = new Map(realmIndex.all.map((r) => [`${r.region}:${r.slug}`, r.name]));

/** Display name of a realm, e.g. "Tarren Mill" for eu/tarren-mill. */
export function realmName(region: string, slug: string): string {
	return realmNames.get(`${region}:${slug}`) ?? titleCase(slug);
}

const base = { className: null, score: null, members: null, lookup: false };

function characterResult(hit: CharacterHit): SearchResult {
	return {
		...base,
		type: 'character',
		name: hit.displayName,
		href: characterPath(hit.region, hit.realm, hit.name),
		realmName: realmName(hit.region, hit.realm),
		region: hit.region,
		className: hit.className,
		score: hit.score && hit.score > 0 ? hit.score : null
	};
}

function unseenCharacter(name: string, realm: RealmRef): SearchResult {
	const lower = name.toLowerCase();
	return {
		...base,
		type: 'character',
		name: lower.charAt(0).toUpperCase() + lower.slice(1),
		href: characterPath(realm.region, realm.slug, lower),
		realmName: realm.name,
		region: realm.region,
		lookup: true
	};
}

function guildResult(hit: GuildHit): SearchResult {
	return {
		...base,
		type: 'guild',
		name: hit.name,
		href: guildPath({ region: hit.region, realm: hit.realm, slug: hit.slug }),
		realmName: hit.realmName,
		region: hit.region
	};
}

function unseenGuild(name: string, realm: RealmRef): SearchResult | null {
	const key = guildKeyFrom(realm.region, realm.slug, name);
	if (!key) return null;
	return {
		...base,
		type: 'guild',
		name: titleCase(name),
		href: guildPath(key),
		realmName: realm.name,
		region: realm.region,
		lookup: true
	};
}

async function linkResults(target: LinkTarget): Promise<SearchResult[]> {
	// Links from the addons squash the realm ("tarrenmill"): find its slug so
	// the stored character matches. Accented EU slugs ("chants-éternels") pass.
	const slug = canonicalRealmSlug(target.region, realmSlug(target.realm));
	if (!isRealmSlug(slug)) return [];
	const realm = { region: target.region, slug, name: realmName(target.region, slug) };

	if (target.kind === 'character') {
		const name = target.name.toLowerCase();
		if (!isCharacterName(name)) return [];
		const [hit] = await searchCharacters({
			text: name,
			prefix: false,
			realms: [{ region: realm.region, realm: slug }],
			limit: 1
		});
		return [hit ? characterResult(hit) : unseenCharacter(name, realm)];
	}

	const key = guildKeyFrom(target.region, slug, target.name);
	if (!key) return [];
	const row = await getGuild(key);
	if (row) return [guildResult(row)];
	const unseen = unseenGuild(target.name, realm);
	return unseen ? [unseen] : [];
}

async function teamResults(code: string): Promise<SearchResult[]> {
	const team = await getSavedTeam(code);
	if (!team) return [];
	return [
		{
			...base,
			type: 'team',
			name: team.name,
			href: teamPath(team.code),
			realmName: null,
			region: null,
			members: team.members.length
		}
	];
}

async function textResults(query: TextQuery): Promise<SearchResult[]> {
	const { whole, name, region, realms, realmExact } = query;
	const lower = name.toLowerCase();
	const isCharacter = isCharacterName(name);
	const realmRefs = realms.map((r) => ({ region: r.region, realm: r.slug }));
	const nameSlug = guildSlug(name);
	const wholeSlug = guildSlug(whole);
	const noCharacters = Promise.resolve<CharacterHit[]>([]);
	const noGuilds = Promise.resolve<GuildHit[]>([]);

	const [exact, started, realmGuilds, wholeGuilds] = await Promise.all([
		isCharacter
			? searchCharacters({
					text: lower,
					prefix: false,
					region,
					realms: realmRefs,
					limit: MAX_CHARACTERS
				})
			: noCharacters,
		isCharacter && lower.length >= 3
			? searchCharacters({
					text: lower,
					prefix: true,
					region,
					realms: realmRefs,
					limit: MAX_CHARACTERS
				})
			: noCharacters,
		realms.length && name !== whole && nameSlug.length >= 2
			? searchGuilds({ text: nameSlug, prefix: true, realms: realmRefs, limit: MAX_GUILDS })
			: noGuilds,
		wholeSlug.length >= 2
			? searchGuilds({ text: wholeSlug, prefix: true, region, limit: MAX_GUILDS })
			: noGuilds
	]);

	const seen = new Set<string>();
	const add = (list: SearchResult[], result: SearchResult | null) => {
		if (!result || seen.has(result.href)) return;
		seen.add(result.href);
		list.push(result);
	};

	// Exact names first, then names the realm makes likely, then longer names.
	const characters: SearchResult[] = [];
	for (const hit of exact) add(characters, characterResult(hit));
	if (isCharacter) {
		for (const realm of realms.slice(0, realmExact ? 3 : 2)) {
			add(characters, unseenCharacter(name, realm));
		}
	}
	for (const hit of started) add(characters, characterResult(hit));

	const guildResults: SearchResult[] = [];
	for (const hit of [...realmGuilds, ...wholeGuilds]) add(guildResults, guildResult(hit));
	// A guild name and its realm: a character name can't have spaces.
	if (realmExact && !isCharacter) {
		for (const realm of realms.slice(0, 2)) add(guildResults, unseenGuild(name, realm));
	}

	return [...characters.slice(0, MAX_CHARACTERS), ...guildResults.slice(0, MAX_GUILDS)];
}

/** Results for a typed query, best first; `preferred` orders same-named realms. */
export async function searchSite(
	input: string,
	preferred: SearchRegion | null = null
): Promise<SearchResult[]> {
	const parsed = parseSearch(input, realmIndex, preferred);
	if (!parsed) return [];
	if (parsed.type === 'team') return teamResults(parsed.code);
	if (parsed.type === 'link') return linkResults(parsed.target);
	return textResults(parsed.query);
}
