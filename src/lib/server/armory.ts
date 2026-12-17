/**
 * Battle.net character data (summary, equipment, statistics) shared by the
 * gearing dashboard API and the character profile pages.
 */
import { getOrRefreshBlizzardAccessToken } from '$lib/auth/blizzardTokenCache';
import { REGIONS } from '$lib/calculations/regions';
import { realmSlug } from '$lib/realm';
import { guildSlugCandidates, guildSlugFromHref } from './guildRoster';
import { fetchWithRateLimit, withAppTokenRetry } from './scoreSources';

/**
 * These lookups run alongside the page's other Battle.net calls, and every
 * retry is another subrequest and more wall time, so allow one retry only.
 */
const BLIZZARD_FETCH_OPTIONS = { maxRetries: 1 };

/**
 * Drop a response body that will not be read. Workers count a connection as
 * open until its body is read or cancelled, and only a few may be open at once.
 */
async function discardBody(res: Response): Promise<void> {
	if (res.bodyUsed) return;
	await res.body?.cancel().catch(() => {});
}

const SLOT_TYPES = [
	'HEAD',
	'NECK',
	'SHOULDER',
	'CHEST',
	'WAIST',
	'LEGS',
	'FEET',
	'WRIST',
	'HANDS',
	'FINGER_1',
	'FINGER_2',
	'TRINKET_1',
	'TRINKET_2',
	'BACK',
	'MAIN_HAND',
	'OFF_HAND'
] as const;

/** NN combat ratings extracted from Blizzard equipment `stats`. */
export type ArmoryCombatStats = {
	primary_stat: number;
	crit: number;
	haste: number;
	mastery: number;
	versatility: number;
};

/** Live character-sheet ratings from `/statistics` (all three primaries kept). */
export type ArmoryPaperDoll = {
	strength: number;
	agility: number;
	intellect: number;
	crit: number;
	haste: number;
	mastery: number;
	versatility: number;
};

export type EquippedPiece = {
	slot: string;
	itemId: number;
	bonusIds: number[];
	itemLevel: number;
	name: string;
	quality?: { type?: string; name?: string };
	inventoryType?: string;
	/** Present when Battle.net returned usable combat ratings for the piece. */
	combatStats?: ArmoryCombatStats;
	/** True when the piece has a permanent enchant. */
	enchanted?: boolean;
	/** Gem sockets on the piece and how many hold a gem. */
	sockets?: { total: number; filled: number };
};

export type GearingCharacterResponse = {
	name: string;
	realm: string;
	region: string;
	level: number | null;
	characterClass: string | null;
	activeSpec: string | null;
	equipped: EquippedPiece[];
	/** Live character-sheet ratings when `/statistics` succeeded. */
	paperDoll?: ArmoryPaperDoll | null;
	notes: string[];
};

type BlizzardEquipmentResponse = {
	character?: { name?: string; id?: number };
	equipped_items?: Array<{
		item?: { id?: number };
		slot?: { type?: string; name?: string };
		name?: string;
		level?: { value?: number };
		quality?: { type?: string; name?: string };
		bonus_list?: number[];
		inventory_type?: { type?: string; name?: string };
		enchantments?: Array<{ enchantment_id?: number; enchantment_slot?: { type?: string } }>;
		sockets?: Array<{ item?: { id?: number } }>;
		stats?: Array<{
			type?: { type?: string; name?: string };
			value?: number;
			is_negated?: boolean;
		}>;
	}>;
};

type BlizzardRatingBlock = {
	rating?: number;
	rating_bonus?: number;
	rating_normalized?: number;
	value?: number;
};

type BlizzardEffectiveStat = {
	base?: number;
	effective?: number;
};

type BlizzardStatisticsResponse = {
	strength?: BlizzardEffectiveStat;
	agility?: BlizzardEffectiveStat;
	intellect?: BlizzardEffectiveStat;
	mastery?: BlizzardRatingBlock;
	melee_crit?: BlizzardRatingBlock;
	ranged_crit?: BlizzardRatingBlock;
	spell_crit?: BlizzardRatingBlock;
	melee_haste?: BlizzardRatingBlock;
	ranged_haste?: BlizzardRatingBlock;
	spell_haste?: BlizzardRatingBlock;
	/** Raw versatility rating on the character sheet. */
	versatility?: number;
};

export function combatStatsFromBlizzard(
	stats: NonNullable<NonNullable<BlizzardEquipmentResponse['equipped_items']>[number]['stats']>
): ArmoryCombatStats | undefined {
	const out: ArmoryCombatStats = {
		primary_stat: 0,
		crit: 0,
		haste: 0,
		mastery: 0,
		versatility: 0
	};
	for (const row of stats) {
		if (row.is_negated) continue;
		const t = (row.type?.type || '').toUpperCase();
		const v = Number(row.value) || 0;
		if (!v) continue;
		switch (t) {
			case 'INTELLECT':
			case 'STRENGTH':
			case 'AGILITY':
				out.primary_stat += v;
				break;
			case 'CRIT_RATING':
				out.crit += v;
				break;
			case 'HASTE_RATING':
				out.haste += v;
				break;
			case 'MASTERY':
			case 'MASTERY_RATING':
				out.mastery += v;
				break;
			case 'VERSATILITY':
				out.versatility += v;
				break;
			default:
				break;
		}
	}
	if (
		out.primary_stat === 0 &&
		out.crit === 0 &&
		out.haste === 0 &&
		out.mastery === 0 &&
		out.versatility === 0
	) {
		return undefined;
	}
	return out;
}

function ratingOf(block: BlizzardRatingBlock | undefined): number {
	if (!block) return 0;
	// Prefer raw combat rating (matches addon GetCombatRating). `value` is %.
	const rating = Number(block.rating);
	if (Number.isFinite(rating) && rating !== 0) return rating;
	const normalized = Number(block.rating_normalized);
	if (Number.isFinite(normalized) && normalized !== 0) return normalized;
	return 0;
}

function effectiveOf(stat: BlizzardEffectiveStat | undefined): number {
	const n = Number(stat?.effective);
	return Number.isFinite(n) ? n : 0;
}

export function paperDollFromStatistics(stats: BlizzardStatisticsResponse): ArmoryPaperDoll | null {
	const strength = effectiveOf(stats.strength);
	const agility = effectiveOf(stats.agility);
	const intellect = effectiveOf(stats.intellect);
	const crit = Math.max(
		ratingOf(stats.melee_crit),
		ratingOf(stats.ranged_crit),
		ratingOf(stats.spell_crit)
	);
	const haste = Math.max(
		ratingOf(stats.melee_haste),
		ratingOf(stats.ranged_haste),
		ratingOf(stats.spell_haste)
	);
	const mastery = ratingOf(stats.mastery);
	const versatility = Number(stats.versatility) || 0;

	if (
		strength === 0 &&
		agility === 0 &&
		intellect === 0 &&
		crit === 0 &&
		haste === 0 &&
		mastery === 0 &&
		versatility === 0
	) {
		return null;
	}

	return { strength, agility, intellect, crit, haste, mastery, versatility };
}

type BlizzardSummaryResponse = {
	name?: string;
	level?: number;
	character_class?: { name?: string };
	active_spec?: { name?: string };
	realm?: { slug?: string; name?: string };
	guild?: { name?: string; realm?: { slug?: string }; key?: { href?: string } };
	average_item_level?: number;
	equipped_item_level?: number;
};

/** Summary, equipment and statistics for one character, as the site uses them. */
export type ArmoryProfile = GearingCharacterResponse & {
	realmSlug: string;
	/** `slug` is Battle.net's guild slug, absent in copies stored before it was kept. */
	guild: { name: string; realmSlug: string; slug?: string } | null;
	equippedItemLevel: number | null;
};

/** Regions the Battle.net lookups accept: the site's one region list. */
export const ARMORY_REGIONS: ReadonlySet<string> = new Set<string>(REGIONS);

export function isPermanentEnchant(e: { enchantment_slot?: { type?: string } }): boolean {
	const slot = e.enchantment_slot?.type;
	return !slot || slot === 'PERMANENT';
}

/**
 * Fetch summary, equipment and statistics from Battle.net. Returns null when
 * the character does not exist (or its profile is private); throws on other
 * failures.
 */
export async function fetchArmoryProfile(
	region: string,
	realm: string,
	name: string
): Promise<ArmoryProfile | null> {
	const regionLc = region.toLowerCase();
	const realmLc = realmSlug(realm);
	const nameLc = name.toLowerCase();

	const ns = `profile-${regionLc}`;
	const base = `https://${encodeURIComponent(regionLc)}.api.blizzard.com/profile/wow/character/${encodeURIComponent(realmLc)}/${encodeURIComponent(nameLc)}`;
	// A 401 (revoked or rotated app token) gets a new token and one more try.
	const get = (url: string) =>
		withAppTokenRetry(getOrRefreshBlizzardAccessToken, (token) =>
			fetchWithRateLimit(
				url,
				{ headers: { Authorization: `Bearer ${token}` } },
				BLIZZARD_FETCH_OPTIONS
			)
		);

	const summaryUrl = `${base}?namespace=${encodeURIComponent(ns)}&locale=en_US`;
	const equipUrl = `${base}/equipment?namespace=${encodeURIComponent(ns)}&locale=en_US`;
	const statsUrl = `${base}/statistics?namespace=${encodeURIComponent(ns)}&locale=en_US`;

	// Settled, so one failed request still lets the bodies of the others be freed.
	const settled = await Promise.allSettled([get(summaryUrl), get(equipUrl), get(statsUrl)]);
	const responses = settled.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
	const discardAll = () => Promise.all(responses.map(discardBody));
	const failed = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected');
	if (failed) {
		await discardAll();
		throw failed.reason;
	}
	const [summaryRes, equipRes, statsRes] = responses as [Response, Response, Response];

	if (summaryRes.status === 404 || equipRes.status === 404) {
		await discardAll();
		return null;
	}
	if (!summaryRes.ok) {
		await discardAll();
		throw new Error(`Summary endpoint error: status ${summaryRes.status}`);
	}
	if (!equipRes.ok) {
		await discardAll();
		throw new Error(`Equipment endpoint error: status ${equipRes.status}`);
	}

	const summary = (await summaryRes.json()) as BlizzardSummaryResponse;
	const equipment = (await equipRes.json()) as BlizzardEquipmentResponse;

	let paperDoll: ArmoryPaperDoll | null = null;
	if (statsRes.ok) {
		const statistics = (await statsRes.json()) as BlizzardStatisticsResponse;
		paperDoll = paperDollFromStatistics(statistics);
	} else {
		await discardBody(statsRes);
	}

	const equipped: EquippedPiece[] = [];
	for (const row of equipment.equipped_items ?? []) {
		const itemId = row.item?.id;
		if (!itemId) continue;
		const slotType = row.slot?.type ?? 'UNKNOWN';
		const sockets = row.sockets ?? [];
		equipped.push({
			slot: slotType,
			itemId,
			bonusIds: Array.isArray(row.bonus_list) ? row.bonus_list.map(Number) : [],
			itemLevel: Number(row.level?.value ?? 0) || 0,
			name: row.name ?? `Item ${itemId}`,
			quality: row.quality,
			inventoryType: row.inventory_type?.type,
			combatStats: row.stats?.length ? combatStatsFromBlizzard(row.stats) : undefined,
			enchanted: (row.enchantments ?? []).some(isPermanentEnchant),
			sockets: { total: sockets.length, filled: sockets.filter((s) => s.item?.id).length }
		});
	}

	// Stable slot order for UI.
	equipped.sort((a, b) => {
		const ai = SLOT_TYPES.indexOf(a.slot as (typeof SLOT_TYPES)[number]);
		const bi = SLOT_TYPES.indexOf(b.slot as (typeof SLOT_TYPES)[number]);
		return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
	});

	return {
		name: summary.name ?? name,
		realm: summary.realm?.name ?? realm,
		realmSlug: summary.realm?.slug ?? realmLc,
		region: regionLc,
		level: summary.level ?? null,
		characterClass: summary.character_class?.name ?? null,
		activeSpec: summary.active_spec?.name ?? null,
		guild: summary.guild?.name
			? {
					name: summary.guild.name,
					realmSlug: summary.guild.realm?.slug ?? realmLc,
					slug:
						guildSlugFromHref(summary.guild.key?.href) ?? guildSlugCandidates(summary.guild.name)[0]
				}
			: null,
		equippedItemLevel:
			typeof summary.equipped_item_level === 'number' ? summary.equipped_item_level : null,
		equipped,
		paperDoll,
		notes: []
	};
}

// ---- Raid progress ----------------------------------------------------------

export interface RaidEncounterProgress {
	name: string;
	kills: number;
}

export interface RaidModeProgress {
	/** LFR, NORMAL, HEROIC or MYTHIC. */
	difficulty: string;
	completed: number;
	total: number;
	encounters: RaidEncounterProgress[];
}

export interface RaidInstanceProgress {
	name: string;
	modes: RaidModeProgress[];
}

type BlizzardRaidEncountersResponse = {
	expansions?: Array<{
		expansion?: { name?: string };
		instances?: Array<{
			instance?: { name?: string };
			modes?: Array<{
				difficulty?: { type?: string };
				progress?: {
					completed_count?: number;
					total_count?: number;
					encounters?: Array<{ encounter?: { name?: string }; completed_count?: number }>;
				};
			}>;
		}>;
	}>;
};

/** Instances of the latest expansion the character has raided, from Battle.net. */
export function parseRaidProgress(body: BlizzardRaidEncountersResponse): RaidInstanceProgress[] {
	const expansions = body.expansions ?? [];
	const latest = expansions[expansions.length - 1];
	return (latest?.instances ?? [])
		.map((instance) => ({
			name: instance.instance?.name ?? '',
			modes: (instance.modes ?? []).map((mode) => ({
				difficulty: mode.difficulty?.type ?? 'UNKNOWN',
				completed: mode.progress?.completed_count ?? 0,
				total: mode.progress?.total_count ?? 0,
				encounters: (mode.progress?.encounters ?? []).map((e) => ({
					name: e.encounter?.name ?? '',
					kills: e.completed_count ?? 0
				}))
			}))
		}))
		.filter((instance) => instance.name);
}

/** Raid progress, or null when Battle.net doesn't return it (never fatal for a profile). */
export async function fetchRaidProgress(
	region: string,
	realm: string,
	name: string
): Promise<RaidInstanceProgress[] | null> {
	const regionLc = region.toLowerCase();
	const realmLc = realmSlug(realm);
	try {
		const url =
			`https://${encodeURIComponent(regionLc)}.api.blizzard.com/profile/wow/character/` +
			`${encodeURIComponent(realmLc)}/${encodeURIComponent(name.toLowerCase())}/encounters/raids` +
			`?namespace=profile-${encodeURIComponent(regionLc)}&locale=en_US`;
		const res = await withAppTokenRetry(getOrRefreshBlizzardAccessToken, (token) =>
			fetchWithRateLimit(
				url,
				{ headers: { Authorization: `Bearer ${token}` } },
				BLIZZARD_FETCH_OPTIONS
			)
		);
		if (!res.ok) {
			await discardBody(res);
			return null;
		}
		return parseRaidProgress((await res.json()) as BlizzardRaidEncountersResponse);
	} catch {
		return null;
	}
}
