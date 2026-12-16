/**
 * A signed-in account's characters, saved teams and guilds, for the profile
 * menu and the profile page. Characters come from the stored Battle.net
 * roster (synced at sign-in) with the latest scores the site has; guilds are
 * the guilds those characters are in.
 */
import type { AccountCharacter, AccountGuild, AccountSummary } from '$lib/account/types';
import { getStoredCharacters, type StoredCharacter } from '$lib/data/myWow/userCharacters';
import { knownScores, type KnownScore } from '$lib/db/playerCollection';
import { listSavedTeams } from '$lib/db/savedTeams';
import { getLinkByUser } from '$lib/db/discordLinks';
import { getPreferences, hiddenAmong } from '$lib/db/publicProfiles';
import { getUserDb } from '$lib/db/userDb';
import { ownProfileOf, type OwnProfile } from '$lib/calculations/publicProfile';
import { teamSummary } from '$lib/calculations/savedTeam';
import { characterPath } from '$lib/calculations/characterProfile';
import { guildKeyFrom, guildPath } from '$lib/calculations/guildView';
import { realmName } from '$lib/server/siteSearch';
import { logServerError } from '$lib/server/logger';

function scoreKey(c: StoredCharacter): string {
	return `${c.region}:${c.realmSlug}:${c.characterName.toLowerCase()}`;
}

/** The account's characters with their stored scores: highest score, then level, first. */
export function accountCharacters(
	stored: StoredCharacter[],
	scores: Map<string, KnownScore>
): AccountCharacter[] {
	return stored
		.map((c) => {
			const known = scores.get(scoreKey(c));
			return {
				name: c.characterName,
				region: c.region,
				realm: c.realmSlug,
				realmName: c.realmName,
				className: c.className ?? known?.className ?? null,
				level: c.level,
				score: known?.score && known.score > 0 ? known.score : null,
				href: characterPath(c.region, c.realmSlug, c.characterName)
			};
		})
		.sort(
			(a, b) =>
				(b.score ?? -1) - (a.score ?? -1) || b.level - a.level || a.name.localeCompare(b.name)
		);
}

/** Guilds the characters are in, the one with most of them first. */
export function guildsOf(characters: StoredCharacter[]): AccountGuild[] {
	const guilds = new Map<string, AccountGuild>();
	for (const c of characters) {
		if (!c.guildName || !c.guildRealm) continue;
		const region = c.guildRegion ?? c.region;
		const key = guildKeyFrom(region, c.guildRealm, c.guildName);
		if (!key) continue;
		const href = guildPath(key);
		const known = guilds.get(href);
		if (known) {
			known.characters += 1;
			continue;
		}
		guilds.set(href, {
			name: c.guildName,
			region,
			realmName: c.guildRealm === c.realmSlug ? c.realmName : realmName(region, c.guildRealm),
			href,
			characters: 1
		});
	}
	return [...guilds.values()].sort(
		(a, b) => b.characters - a.characters || a.name.localeCompare(b.name)
	);
}

/**
 * Everything the profile menu shows. Characters and teams must load; scores,
 * the Discord link and the public profile are extras and fall back to none.
 */
export async function loadAccountSummary(userId: string): Promise<AccountSummary> {
	const [stored, teams, discord, preferences] = await Promise.all([
		getStoredCharacters(userId),
		listSavedTeams(userId),
		getLinkByUser(userId).catch((error) => {
			logServerError('account', 'discord link lookup failed', error);
			return null;
		}),
		// Undefined when the lookup failed: then the page says nothing about the profile.
		getPreferences(userId).catch((error) => {
			logServerError('account', 'profile lookup failed', error);
			return undefined;
		})
	]);
	const keys = stored.map((c) => ({
		region: c.region,
		realm: c.realmSlug,
		name: c.characterName.toLowerCase()
	}));
	// In a request getUserDb() already returns that request's client; passing
	// it keeps the two queries on one client outside a request (tests, scripts).
	const db = getUserDb();
	const [scores, hidden] = await Promise.all([
		knownScores(keys, db).catch((error) => {
			logServerError('account', 'score lookup failed', error);
			return new Map<string, KnownScore>();
		}),
		hiddenAmong(keys, db).catch((error) => {
			logServerError('account', 'hidden lookup failed', error);
			return null;
		})
	]);
	return {
		characters: accountCharacters(stored, scores),
		teams: teams.map(teamSummary),
		guilds: guildsOf(stored),
		discordLinked: discord !== null,
		profile:
			preferences !== undefined && hidden
				? ownProfileOf(userId, stored, { preferences, hidden, scores })
				: null
	};
}

/**
 * The account's public profile alone: its main and whether others see it, as
 * the profile menu has it. Null when it didn't load.
 */
export async function loadOwnProfile(userId: string): Promise<OwnProfile | null> {
	try {
		const [stored, preferences] = await Promise.all([
			getStoredCharacters(userId),
			getPreferences(userId)
		]);
		const keys = stored.map((c) => ({
			region: c.region,
			realm: c.realmSlug,
			name: c.characterName.toLowerCase()
		}));
		// In a request getUserDb() already returns that request's client; passing
		// it keeps the two queries on one client outside a request (tests, scripts).
		const db = getUserDb();
		const [scores, hidden] = await Promise.all([knownScores(keys, db), hiddenAmong(keys, db)]);
		return ownProfileOf(userId, stored, { preferences, hidden, scores });
	} catch (error) {
		logServerError('account', 'profile lookup failed', error);
		return null;
	}
}
