/**
 * Battle.net guild data (profile namespace): the guild summary and its roster.
 * The roster lists every member with level, class and guild rank, but no
 * scores; those come from each member's season profile (seasonProfile.ts).
 */
import { classById } from '$lib/data/specIds';
import type { GameDataGet } from './leaderboards';

export interface GuildKey {
	region: string;
	/** Realm slug of the guild. */
	realm: string;
	/** Battle.net guild slug. */
	slug: string;
}

export interface GuildInfo {
	name: string;
	realmName: string;
	faction: 'ALLIANCE' | 'HORDE' | null;
}

export interface RosterMember {
	/** Display name as Battle.net returns it. */
	name: string;
	realmSlug: string;
	level: number;
	className: string | null;
	/** Guild rank index; 0 is the guild master. */
	rank: number;
}

type Obj = Record<string, unknown>;

function obj(value: unknown): Obj | null {
	return value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : null;
}

function num(value: unknown): number | null {
	return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Slugs to try for a typed guild name, most likely first. Battle.net slugs are
 * the lowercase name with spaces as hyphens; apostrophes are tried both ways.
 */
export function guildSlugCandidates(name: string): string[] {
	const base = name.trim().toLowerCase().replace(/\s+/g, '-');
	if (!base) return [];
	return [...new Set([base, base.replace(/['’]/g, '')])].filter(Boolean);
}

/** The slug from a Battle.net guild link, e.g. `.../data/wow/guild/tarren-mill/pugs-anonymous?...`. */
export function guildSlugFromHref(href: unknown): string | null {
	if (typeof href !== 'string') return null;
	const match = href.match(/\/data\/wow\/guild\/[^/]+\/([^/?#]+)/);
	if (!match) return null;
	try {
		return decodeURIComponent(match[1]).toLowerCase();
	} catch {
		return null;
	}
}

export function parseGuildInfo(json: unknown): GuildInfo | null {
	const guild = obj(json);
	if (!guild || typeof guild.name !== 'string') return null;
	const faction = obj(guild.faction)?.type;
	const realm = obj(guild.realm);
	return {
		name: guild.name,
		realmName: typeof realm?.name === 'string' ? realm.name : '',
		faction: faction === 'ALLIANCE' || faction === 'HORDE' ? faction : null
	};
}

export function parseRoster(json: unknown): RosterMember[] {
	const members: RosterMember[] = [];
	const list = obj(json)?.members;
	for (const entry of Array.isArray(list) ? list : []) {
		const member = obj(entry);
		const character = obj(member?.character);
		const name = character?.name;
		const realmSlug = obj(character?.realm)?.slug;
		const level = num(character?.level);
		if (typeof name !== 'string' || typeof realmSlug !== 'string' || level === null) continue;
		members.push({
			name,
			realmSlug: realmSlug.toLowerCase(),
			level,
			className: classById(num(obj(character?.playable_class)?.id)),
			rank: num(member?.rank) ?? 99
		});
	}
	return members;
}

export interface FetchedGuild {
	slug: string;
	info: GuildInfo;
	members: RosterMember[];
}

/**
 * The guild and its roster, trying each slug in turn. Null when no slug
 * matches a guild; throws when Battle.net fails.
 */
export async function fetchGuild(
	get: GameDataGet,
	realm: string,
	slugs: string[]
): Promise<FetchedGuild | null> {
	for (const slug of slugs) {
		const base = `/data/wow/guild/${encodeURIComponent(realm)}/${encodeURIComponent(slug)}`;
		const [summary, roster] = await Promise.all([get(base), get(`${base}/roster`)]);
		if (summary === null || roster === null) continue;
		const info = parseGuildInfo(summary);
		if (!info) continue;
		return { slug, info, members: parseRoster(roster) };
	}
	return null;
}
