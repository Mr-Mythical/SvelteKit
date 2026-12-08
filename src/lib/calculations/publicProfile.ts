/**
 * Public profiles: a player's page at /profile/<BattleTag>, with the `#` of
 * the BattleTag written as a hyphen, the way Battle.net's own links do
 * ("Thrall#1234" is /profile/Thrall-1234). A profile is public unless its
 * player makes it private.
 */

/**
 * Key in user_profiles.preferences: what the player chose for their profile.
 * False keeps it private, true shows it, and an account that never chose has
 * no value, which shows it too.
 */
export const PUBLIC_PROFILE_PREFERENCE = 'publicProfile';

export interface Battletag {
	name: string;
	/** The digits after the `#`. */
	number: string;
}

// Battle.net allows letters and digits, accented and non-Latin ones included.
const NAME = /^[\p{L}\p{N}]{2,24}$/u;
const NUMBER = /^\d{3,8}$/;

/** The parts of "Thrall#1234". Null for anything that is not a BattleTag. */
export function parseBattletag(tag: string | null | undefined): Battletag | null {
	if (!tag) return null;
	const at = tag.lastIndexOf('#');
	if (at < 0) return null;
	const name = tag.slice(0, at).trim();
	const number = tag.slice(at + 1).trim();
	return NAME.test(name) && NUMBER.test(number) ? { name, number } : null;
}

/** The profile page of a BattleTag. Null when the text is not a BattleTag. */
export function profilePath(tag: string | null | undefined): string | null {
	const parsed = parseBattletag(tag);
	return parsed ? `/profile/${encodeURIComponent(parsed.name)}-${parsed.number}` : null;
}

/** The BattleTag a profile URL names: "Thrall-1234" is "Thrall#1234". */
export function battletagFromParam(param: string | null | undefined): string | null {
	if (!param) return null;
	const at = param.lastIndexOf('-');
	if (at < 0) return null;
	const parsed = parseBattletag(`${param.slice(0, at)}#${param.slice(at + 1)}`);
	return parsed ? `${parsed.name}#${parsed.number}` : null;
}

/**
 * Whether a profile with these stored preferences is public: every profile is,
 * except one whose player made it private. The guild players query in
 * `$lib/db/publicProfiles` applies the same rule in SQL.
 */
export function isPublicProfile(preferences: unknown): boolean {
	if (!preferences || typeof preferences !== 'object') return true;
	return (preferences as Record<string, unknown>)[PUBLIC_PROFILE_PREFERENCE] !== false;
}

/** An account's own profile: where it is, and whether anyone else can open it. */
export interface OwnProfile {
	path: string;
	public: boolean;
}

/** Null for an account without a BattleTag the site can make a link from. */
export function ownProfileOf(
	account: { battletag: string | null; preferences: unknown } | null | undefined
): OwnProfile | null {
	const path = profilePath(account?.battletag);
	return account && path ? { path, public: isPublicProfile(account.preferences) } : null;
}
