/** What the profile menu and the profile page show of a signed-in account. */
import type { SavedTeamSummary } from '$lib/calculations/savedTeam';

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
}
