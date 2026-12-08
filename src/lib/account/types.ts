/** What the profile menu, the profile page and the home page show of a signed-in account. */
import type { SavedTeamSummary } from '$lib/calculations/savedTeam';
import type { MainSummary } from '$lib/calculations/dashboard';
import type { OwnProfile } from '$lib/calculations/publicProfile';

export interface AccountCharacter {
	name: string;
	region: string;
	/** Realm slug. */
	realm: string;
	realmName: string;
	className: string | null;
	level: number;
	/** Latest Mythic+ score the site has, or null. */
	score: number | null;
	href: string;
}

export interface AccountGuild {
	name: string;
	region: string;
	realmName: string;
	href: string;
	/** How many of the account's characters are in it. */
	characters: number;
}

export interface AccountSummary {
	/** Highest score first, then highest level. */
	characters: AccountCharacter[];
	/** Most recently changed first. */
	teams: SavedTeamSummary[];
	/** Most of the account's characters first. */
	guilds: AccountGuild[];
	discordLinked: boolean;
	/** The account's public profile: its main and whether others see it. Null when it didn't load. */
	profile: OwnProfile | null;
}

export interface DashboardCharacter extends AccountCharacter {
	/** `region:realm:name`, lowercase. */
	key: string;
}

export interface DashboardMain extends DashboardCharacter {
	/** Null when the character couldn't be loaded. */
	summary: MainSummary | null;
	/** True when a refresh failed and an older copy is shown. */
	stale: boolean;
}

/** The signed-in home page. */
export interface Dashboard {
	/** Highest score first. */
	characters: DashboardCharacter[];
	main: DashboardMain | null;
	/** The latest saved team with the main in it, else the latest saved team. */
	team: SavedTeamSummary | null;
}
