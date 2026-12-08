/**
 * A player's public profile: their BattleTag, the characters on their
 * Battle.net account and the gradient those make. Public unless the player
 * makes it private; a private profile and one that does not exist look the
 * same to everyone but its owner.
 *
 * Characters whose page the owner hid are never part of it: not in the list,
 * not in the gradient and not in the guilds.
 */
import type { AccountGuild } from '$lib/account/types';
import { getStoredCharacters } from '$lib/data/myWow/userCharacters';
import { lookupKey, lookupStates } from '$lib/db/accountLookups';
import { preferredMain } from '$lib/account/preferences';
import type { UserDb } from '$lib/db/characterSnapshots';
import { findProfileByBattletag, getProfileOwner, hiddenAmong } from '$lib/db/publicProfiles';
import { getUserDb } from '$lib/db/userDb';
import { setUserPreference } from '$lib/db/users';
import {
	PUBLIC_PROFILE_PREFERENCE,
	isPublicProfile,
	ownProfileOf,
	profilePath,
	type OwnProfile
} from '$lib/calculations/publicProfile';
import { memberKey } from '$lib/calculations/teamPlan';
import { guildsOf } from './account';
import {
	characterKeyOf,
	refreshAccountScores,
	scoredCharacters,
	type ScoredCharacter
} from './accountScores';
import { MEMBER_FRESH_MS, type Readers, type RefreshProgress } from './guildService';
import { supporterBadges } from './supporterBadges';

/**
 * While a profile is open, a character is looked up again after this long
 * and after each weekly reset: the same pace as a guild page. The owner's own
 * Gradient Grinder page keeps them fresher.
 */
export const PROFILE_FRESH_MS = MEMBER_FRESH_MS;

type WaitUntil = (promise: Promise<unknown>) => void;

export interface PublicProfile {
	/** As Battle.net writes it: "Thrall#1234". */
	battletag: string;
	/** The page's own address: /profile/Thrall-1234. */
	path: string;
	/** False only for the owner looking at a profile they made private. */
	public: boolean;
	/** The viewer is the account's owner. */
	owner: boolean;
	/** The characters shown, highest score first. */
	characters: ScoredCharacter[];
	/** Owner only: characters left out because their page is hidden. */
	hiddenCount: number;
	guilds: AccountGuild[];
	/** The page of the main character the player picked, when it is shown. */
	main: string | null;
	supporter: boolean;
	/** Characters waiting for a Battle.net check: the page starts one. */
	due: number;
	/** The oldest of the characters' last checks. */
	checkedAt: Date | null;
}

/**
 * The profile of a BattleTag as this viewer may see it. Null when there is
 * none, or when it is private and the viewer is not its owner.
 */
export async function loadPublicProfile(
	battletag: string,
	viewerId: string | null,
	opts: { now?: Date; db?: UserDb; waitUntil?: WaitUntil } = {}
): Promise<PublicProfile | null> {
	const db = opts.db ?? getUserDb();
	const account = await findProfileByBattletag(battletag, db);
	const path = account && profilePath(account.battletag);
	if (!account || !path) return null;
	const owner = viewerId !== null && viewerId === account.userId;
	const isPublic = isPublicProfile(account.preferences);
	if (!isPublic && !owner) return null;

	const stored = await getStoredCharacters(account.userId, db);
	const hidden = await hiddenAmong(stored.map(characterKeyOf), db);
	const visible = stored.filter((c) => !hidden.has(lookupKey(characterKeyOf(c))));
	const states = await lookupStates(visible.map(characterKeyOf), db);
	const scores = scoredCharacters(visible, states, opts.now ?? new Date(), PROFILE_FRESH_MS);

	const mainKey = preferredMain(account.preferences);
	const main = mainKey ? scores.characters.find((c) => memberKey(c) === mainKey)?.href : undefined;
	const badged = await supporterBadges(
		visible.map((c) => lookupKey(characterKeyOf(c))),
		opts.waitUntil
	);

	return {
		battletag: account.battletag,
		path,
		public: isPublic,
		owner,
		characters: scores.characters,
		hiddenCount: owner ? stored.length - visible.length : 0,
		guilds: guildsOf(visible),
		main: main ?? null,
		supporter: badged.length > 0,
		due: scores.due,
		checkedAt: scores.checkedAt
	};
}

/** The signed-in account's own profile address and whether it is public. Null without a BattleTag. */
export async function ownProfile(userId: string, db?: UserDb): Promise<OwnProfile | null> {
	return ownProfileOf(await getProfileOwner(userId, db));
}

/** Make the account's profile public or private. Null when the account has no BattleTag stored. */
export async function setProfileVisibility(
	userId: string,
	makePublic: boolean
): Promise<OwnProfile | null> {
	const profile = await ownProfile(userId);
	if (!profile) return null;
	// The choice is stored either way, so it holds whatever the default is.
	await setUserPreference(userId, PUBLIC_PROFILE_PREFERENCE, makePublic);
	return { path: profile.path, public: makePublic };
}

/**
 * Look up the next batch of a profile's characters that are due, for anyone
 * who may see the profile. Hidden characters are left alone, so the numbers
 * that come back say nothing about them. Null when the viewer may not see
 * the profile.
 */
export async function refreshProfileScores(
	battletag: string,
	viewerId: string | null,
	opts: { now?: Date; db?: UserDb; readersFor?: (region: string) => Readers } = {}
): Promise<RefreshProgress | null> {
	const db = opts.db ?? getUserDb();
	const account = await findProfileByBattletag(battletag, db);
	if (!account) return null;
	if (!isPublicProfile(account.preferences) && viewerId !== account.userId) return null;
	const stored = await getStoredCharacters(account.userId, db);
	const hidden = await hiddenAmong(stored.map(characterKeyOf), db);
	return refreshAccountScores(account.userId, {
		...opts,
		db,
		freshMs: PROFILE_FRESH_MS,
		skip: hidden
	});
}
