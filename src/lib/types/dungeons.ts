import { SEASON_DUNGEONS } from '$lib/data/season';

export interface Run {
	dungeon: string;
	short_name: string;
	mythic_level: number;
	par_time_ms: number;
	num_keystone_upgrades: number;
	score: number;
}

export interface DungeonOption {
	value: string;
	label: string;
	/** Short name as the rest of the site writes it (matches MrMythical SHORT_NAMES). */
	short_name: string;
}

/**
 * The current season's Mythic+ pool for the calculator, team planner and
 * goal plans. It comes from SEASON_DUNGEONS in $lib/data/season, so a new
 * season is one edit there.
 */
export const dungeons: DungeonOption[] = SEASON_DUNGEONS.map((d) => ({
	value: d.name,
	label: d.name,
	short_name: d.shortName
}));

export const dungeonCount = dungeons.length;

export class Dungeons {
	runs: Run[];
	constructor() {
		this.runs = [];
		for (let i = 0; i < dungeonCount; i++) {
			this.runs.push({
				dungeon: dungeons[i].value,
				short_name: dungeons[i].short_name,
				mythic_level: 0,
				par_time_ms: 0,
				num_keystone_upgrades: 1,
				score: 0
			});
		}
	}
}
