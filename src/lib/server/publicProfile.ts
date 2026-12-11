/**
 * A player's public profile as the pages show it. The profile is the
 * player's main character (see `$lib/calculations/publicProfile`): a
 * character's page shows the gradient of the account it is on and names the
 * main, and guild pages list the player under it. Public unless the player
 * makes it private; a private profile and no profile look the same to
 * everyone but its owner.
 *
 * Characters whose page the owner hid are never part of it: not in the
 * gradient, not as the main and not on guild pages.
 */
import { statementChunks } from '$lib/db/_helpers';
import { lookupKey, lookupStates, type LookupState } from '$lib/db/accountLookups';
import type { CharacterKey, UserDb } from '$lib/db/characterSnapshots';
import { characterAccountCharacters, hiddenAmong } from '$lib/db/publicProfiles';
import { getUserDb } from '$lib/db/userDb';
import { setUserPreference } from '$lib/db/users';
import {
	PUBLIC_PROFILE_PREFERENCE,
	buildProfiles,
	profileKeyOf,
	profileScores,
	type CharacterAccount,
	type Profile,
	type ProfileCharacterRow
} from '$lib/calculations/publicProfile';
import { accountLookupDue, isLookupDue, refreshAccountScores } from './accountScores';
import { MEMBER_FRESH_MS, type Readers, type RefreshProgress } from './guildService';

/**
 * While one of its characters' pages is open, an account's characters are
 * looked up again after this long and after each weekly reset: the same pace
 * as a guild page. The owner's own Gradient Grinder page keeps them fresher.
 */
export const PROFILE_FRESH_MS = MEMBER_FRESH_MS;

interface Found {
	profile: Profile;
	owner: boolean;
	/** Keys of hidden characters among every account that lists this character. */
	hidden: Set<string>;
	states: Map<string, LookupState>;
	/** The shown characters of the profile's account. */
	rows: ProfileCharacterRow[];
}

const keyOfRow = (row: ProfileCharacterRow): CharacterKey => ({
	region: row.region,
	realm: row.realmSlug,
	name: row.characterName.toLowerCase()
});

/**
 * The profile this character is part of, as this viewer may see it. Null
 * when its player never signed in, when the character's page is hidden, and
 * when the profile is private and the viewer is not its owner.
 */
async function findProfile(
	key: CharacterKey,
	displayName: string,
	viewerId: string | null,
	db: UserDb
): Promise<Found | null> {
	const all = await characterAccountCharacters(
		{ region: key.region, realm: key.realm, name: displayName },
		db
	);
	if (all.length === 0) return null;

	const keys = all.map(keyOfRow);
	// Read together: neither waits for the other.
	const [hidden, looked] = await Promise.all([
		hiddenAmong(keys, db),
		Promise.all(statementChunks(keys).map((chunk) => lookupStates(chunk, db)))
	]);
	const states = new Map<string, LookupState>(looked.flatMap((chunk) => [...chunk]));
	const own = lookupKey(key);
	const profile = buildProfiles(all, { hidden, scores: states }).find((candidate) =>
		candidate.characters.some((character) => character.key === own)
	);
	if (!profile) return null;
	const owner = viewerId !== null && viewerId === profile.userId;
	if (!profile.public && !owner) return null;

	const shown = new Set(profile.characters.map((character) => character.key));
	const rows = all.filter((row) => row.userId === profile.userId && shown.has(profileKeyOf(row)));
	return { profile, owner, hidden, states, rows };
}

function characterAccount(key: CharacterKey, found: Found, now: Date): CharacterAccount {
	const { profile } = found;
	let due = 0;
	for (const row of found.rows) {
		const state = found.states.get(lookupKey(keyOfRow(row)));
		if (isLookupDue(state, accountLookupDue(row.region, now, false, PROFILE_FRESH_MS))) due += 1;
	}
	return {
		scores: profileScores(profile),
		characters: profile.characters.length,
		main: {
			name: profile.main.name,
			className: profile.main.className,
			href: profile.main.href
		},
		isMain: profile.main.key === lookupKey(key),
		owner: found.owner,
		public: profile.public,
		due
	};
}

/**
 * The account behind a character, for its page: the gradient of all the
 * account's shown characters and its main. `displayName` is Battle.net's
 * spelling of the character's name. Stored scores only: nothing is asked of
 * Battle.net here.
 */
export async function loadCharacterAccount(
	key: CharacterKey,
	displayName: string,
	opts: { viewerId?: string | null; now?: Date; db?: UserDb } = {}
): Promise<CharacterAccount | null> {
	const found = await findProfile(key, displayName, opts.viewerId ?? null, opts.db ?? getUserDb());
	return found && characterAccount(key, found, opts.now ?? new Date());
}

export interface CharacterAccountRefresh extends RefreshProgress {
	/** The account as it is after the lookups. */
	account: CharacterAccount;
}

/**
 * Look up the next batch of the characters on this character's account that
 * are due, for anyone who may see its gradient. Hidden characters are left
 * alone, so the numbers that come back say nothing about them. Null when the
 * viewer may not see the account.
 */
export async function refreshCharacterAccount(
	key: CharacterKey,
	displayName: string,
	opts: {
		viewerId?: string | null;
		now?: Date;
		db?: UserDb;
		readersFor?: (region: string) => Readers;
	} = {}
): Promise<CharacterAccountRefresh | null> {
	const db = opts.db ?? getUserDb();
	const now = opts.now ?? new Date();
	const viewerId = opts.viewerId ?? null;
	const found = await findProfile(key, displayName, viewerId, db);
	if (!found) return null;
	const progress = await refreshAccountScores(found.profile.userId, {
		now,
		db,
		readersFor: opts.readersFor,
		freshMs: PROFILE_FRESH_MS,
		skip: found.hidden
	});
	// Nothing was looked up: the account is as it was read.
	const after =
		progress.updated > 0 ? ((await findProfile(key, displayName, viewerId, db)) ?? found) : found;
	return { ...progress, account: characterAccount(key, after, now) };
}

/** Make the account's profile public or private. */
export async function setProfileVisibility(
	userId: string,
	makePublic: boolean
): Promise<{ public: boolean }> {
	// The choice is stored either way, so it holds whatever the default is.
	await setUserPreference(userId, PUBLIC_PROFILE_PREFERENCE, makePublic);
	return { public: makePublic };
}
