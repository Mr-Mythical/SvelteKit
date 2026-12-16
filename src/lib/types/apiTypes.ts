/** Warcraft Logs report types for the raid pages, and the cached OAuth token shape. */

export interface Fight {
	id: number;
	name: string;
	startTime: number;
	endTime: number;
	encounterID: number;
	kill: boolean | null;
	bossPercentage: number;
	difficulty: number;
}

export interface ReportOwner {
	name: string;
}

export interface ReportGuild {
	name: string;
}

export interface FightsAndReportInfoResponse {
	title: string;
	owner: ReportOwner;
	guild: ReportGuild | null; // Null means its a personal report
	fights: Fight[];
}

export interface Player {
	name: string;
	id: number;
	guid: number;
	type: string;
	server: string;
	icon: string;
	specs: Spec[];
	minItemLevel: number;
	maxItemLevel: number;
	potionUse: number;
	healthstoneUse: number;
	/** Unused by the site; Warcraft Logs sends it with every player. */
	combatantInfo: unknown[];
}

export interface Spec {
	spec: string;
	count: number;
}

export interface Series {
	name: string;
	id: number | string;
	guid?: number;
	type: string;
	pointStart: number;
	pointInterval: number;
	total?: number;
	data: number[];
}

export interface CastEvent {
	timestamp: number;
	type: 'cast';
	sourceID: number;
	targetID: number;
	abilityGameID: number;
	abilityName?: string;
	abilityIcon?: string;
	abilityIconUrl?: string;
	fight: number;
}

export interface BossAbility {
	id: number;
	name: string;
	icon?: string;
	iconUrl?: string;
}

export interface DeathEvent {
	timestamp: number;
	targetID: number;
	targetName: string;
	targetClass?: string;
	abilityGameID?: number;
	abilityName?: string;
	killerID?: number;
	killerName?: string;
}

export interface AccessToken {
	token: string;
	expiresIn: number;
	obtainedAt: number;
}

export interface BrowseLogsParams {
	bossId?: number;
	/** Shortest fight, in whole seconds (at most 86400). */
	minDuration?: number;
	/** Longest fight, in whole seconds (at most 86400). */
	maxDuration?: number;
	healerSpecs?: string[];
	page?: number;
	limit?: number;
}

export interface BrowsedLog {
	log_code: string;
	title: string;
	boss_name: string;
	duration_seconds: number;
	healer_composition: string[];
	log_url?: string;
	fight_id: number;
	start_time: number;
	end_time: number;
}

export interface BrowseLogsResponse {
	logs: BrowsedLog[];
	total: number;
	page: number;
	limit: number;
}
