/**
 * The current Mythic+ season. Update this file when a new season starts:
 * the Raider.IO slug and the dungeon pool with Blizzard's ids and timers.
 */

/** Raider.IO slug of the current Mythic+ season. */
export const RAIDERIO_SEASON = 'season-mn-2';
/** Raider.IO expansion id of the current season's expansion (Midnight). */
export const RAIDERIO_EXPANSION_ID = 11;

/**
 * Highest character level in the current expansion. Rosters, guild
 * leaderboards and recent-character lists keep only characters at this level.
 * Not a keystone level: those are MAX_KEY_LEVEL and friends.
 */
export const MAX_CHARACTER_LEVEL = 90;

export interface SeasonDungeon {
	/** Challenge mode id, the dungeon id on Blizzard's leaderboards. */
	id: number;
	name: string;
	/** Short name as the rest of the site writes it. */
	shortName: string;
	timerMs: number;
}

const minutes = (m: number) => m * 60 * 1000;

/** Midnight Season 2 dungeons with their keystone timers. */
export const SEASON_DUNGEONS: readonly SeasonDungeon[] = [
	{ id: 588, name: 'Altar of Fangs', shortName: 'AOF', timerMs: minutes(30) },
	{ id: 584, name: 'The Blinding Vale', shortName: 'BV', timerMs: minutes(30) },
	{ id: 586, name: 'Den of Nalorakk', shortName: 'DON', timerMs: minutes(32) },
	{ id: 249, name: "Kings' Rest", shortName: 'KR', timerMs: minutes(33) },
	{ id: 587, name: 'Murder Row', shortName: 'MR', timerMs: minutes(34) },
	{ id: 399, name: 'Ruby Life Pools', shortName: 'RLP', timerMs: minutes(28) },
	{ id: 250, name: 'Temple of Sethraliss', shortName: 'TOS', timerMs: minutes(32) },
	{ id: 585, name: 'Voidscar Arena', shortName: 'VA', timerMs: minutes(30) }
];

const byId = new Map(SEASON_DUNGEONS.map((d) => [d.id, d]));

export function seasonDungeon(id: number): SeasonDungeon | null {
	return byId.get(id) ?? null;
}
