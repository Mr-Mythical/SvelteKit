/**
 * The data the Mr. Mythical addons carry from the site: the season title in
 * each region, the characters that show a supporter badge, and the public
 * profiles with their gradients. Addons cannot go online, so the leaderboard
 * server reads this once a day (`/api/addon-data`) and writes it into the
 * addons' data files. The shape is the addon data contract (version 1) in the
 * Leaderboard-server README; change both together.
 *
 * Everything here is already public on the site: title cutoffs on /week,
 * badges on character pages, profiles and gradients on character pages and
 * the Gradient Grinder leaderboard. The same rules apply: private profiles and
 * hidden pages are left out.
 */
import { RAIDERIO_SEASON } from '$lib/data/season';
import { TITLE_REGIONS, type TitleRegion } from '$lib/calculations/titleCutoff';
import { gradientBar } from '$lib/calculations/gradient';
import type { RankedProfile } from '$lib/calculations/gradientLeaderboard';
import type { ScoreTier } from '$lib/calculations/scoreColor';
import type { RegionTitle } from './raiderioSeason';

export const ADDON_DATA_VERSION = 1;
/**
 * Profiles in the export, highest gradient first. The database ranks them
 * (see rankedProfiles); the Worker only reshapes the rows, since a request
 * gets about 10 ms of CPU.
 */
export const ADDON_PROFILES_MAX = 2000;

export interface AddonTitle {
	cutoff: number;
	players: number;
	population: number;
	thisWeek: number | null;
	perWeek: number | null;
	projected: number | null;
	projectedAt: string;
	toSeasonEnd: boolean;
	updatedAt: string | null;
	/** Highest first. */
	milestones: { name: string; score: number; players: number; share: number }[];
}

export interface AddonCharacter {
	region: string;
	/** Realm slug. */
	realm: string;
	/** Lowercase. */
	name: string;
}

export interface AddonProfile {
	main: { region: string; realm: string; name: string; className: string | null };
	/** 0 to 1. */
	gradient: number;
	/** Highest score first; whole scores above 0. */
	characters: (AddonCharacter & { score: number })[];
}

/** The parts of the export, each written to its own addon data file. */
export type AddonPart = 'titles' | 'supporters' | 'profiles';

export interface AddonData {
	version: typeof ADDON_DATA_VERSION;
	/**
	 * Parts whose source failed. Such a part is sent empty and must not be
	 * written: the addons keep what they have for it. An empty part that is
	 * not listed here really is empty.
	 */
	failed: AddonPart[];
	generatedAt: string;
	season: string;
	titles: Partial<Record<TitleRegion, AddonTitle>>;
	supporters: AddonCharacter[];
	profiles: AddonProfile[];
}

/** Where the export reads from; the route passes the real sources, tests pass stand-ins. */
export interface AddonDataSources {
	regionTitle(region: TitleRegion, now: Date): Promise<RegionTitle | null>;
	scoreTiers(): Promise<ScoreTier[] | null>;
	/** Characters showing a supporter badge (pledge active, badge on), hidden pages included. */
	supporterCharacters(): Promise<AddonCharacter[]>;
	/** The keys (`region:realm:name`) among these characters whose page is hidden. */
	hiddenAmong(characters: AddonCharacter[]): Promise<Set<string>>;
	/** Public profiles with the highest gradients, as the Gradient Grinder leaderboard ranks them. */
	rankedProfiles(
		bar: NonNullable<ReturnType<typeof gradientBar>>,
		limit: number
	): Promise<RankedProfile[]>;
	log(message: string, error?: unknown): void;
}

const keyOf = (c: AddonCharacter) => `${c.region}:${c.realm}:${c.name}`;

export function titleForAddon({ cutoffs, trend }: RegionTitle): AddonTitle {
	return {
		cutoff: trend.current,
		players: cutoffs.title.players,
		population: cutoffs.population,
		thisWeek: trend.thisWeek,
		perWeek: trend.perWeek,
		projected: trend.projected,
		projectedAt: trend.projectedAt,
		toSeasonEnd: trend.toSeasonEnd,
		updatedAt: cutoffs.updatedAt,
		milestones: [...cutoffs.milestones]
			.sort((a, b) => b.score - a.score)
			.map(({ name, score, players, share }) => ({ name, score, players, share }))
	};
}

/** One entry per character, hidden pages left out, in a stable order. */
export function supportersForAddon(
	characters: AddonCharacter[],
	hidden: Set<string>
): AddonCharacter[] {
	const unique = new Map<string, AddonCharacter>();
	for (const c of characters) {
		const character = { region: c.region, realm: c.realm, name: c.name.toLowerCase() };
		const key = keyOf(character);
		if (!hidden.has(key)) unique.set(key, character);
	}
	return [...unique.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, c]) => c);
}

export function profileForAddon(profile: RankedProfile): AddonProfile {
	return {
		main: {
			region: profile.main.region,
			realm: profile.main.realm,
			name: profile.main.name,
			className: profile.main.className
		},
		gradient: Math.round(profile.gradient * 1e6) / 1e6,
		characters: profile.characters
			.filter((c) => Number.isFinite(c.score) && c.score > 0)
			.map((c) => ({ region: c.region, realm: c.realm, name: c.name, score: Math.round(c.score) }))
			.sort((a, b) => b.score - a.score)
	};
}

/**
 * Build the export. A part whose source fails is sent empty, logged and
 * listed in `failed`, so the leaderboard server leaves that file as it is and
 * the addons keep what they have for it. Titles count as failed when any
 * region's lookup throws, since they share one file.
 */
export async function buildAddonData(
	sources: AddonDataSources,
	now: Date = new Date()
): Promise<AddonData> {
	const failed: AddonPart[] = [];
	const titles: AddonData['titles'] = {};
	let titlesFailed = false;
	await Promise.all(
		TITLE_REGIONS.map(async (region) => {
			try {
				const title = await sources.regionTitle(region, now);
				if (title) titles[region] = titleForAddon(title);
			} catch (error) {
				titlesFailed = true;
				sources.log(`title for ${region} failed`, error);
			}
		})
	);
	if (titlesFailed) failed.push('titles');

	let supporters: AddonCharacter[] = [];
	try {
		const characters = await sources.supporterCharacters();
		supporters = supportersForAddon(characters, await sources.hiddenAmong(characters));
	} catch (error) {
		supporters = [];
		failed.push('supporters');
		sources.log('supporters failed', error);
	}

	let profiles: AddonProfile[] = [];
	try {
		const bar = gradientBar(await sources.scoreTiers());
		if (bar) {
			// Already in leaderboard order: highest gradient first.
			const ranked = await sources.rankedProfiles(bar, ADDON_PROFILES_MAX);
			profiles = ranked.map(profileForAddon);
		} else {
			failed.push('profiles');
			sources.log('no score colours: profiles left out');
		}
	} catch (error) {
		profiles = [];
		failed.push('profiles');
		sources.log('profiles failed', error);
	}

	return {
		version: ADDON_DATA_VERSION,
		failed,
		generatedAt: now.toISOString(),
		season: RAIDERIO_SEASON,
		titles,
		supporters,
		profiles
	};
}
