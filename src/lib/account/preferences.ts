/** What a player picked for their account, kept in user_profiles.preferences. */

/** Key in user_profiles.preferences: the main character's `region:realm:name`. */
export const MAIN_PREFERENCE = 'mainCharacter';

/** The main character a player picked, as `region:realm:name`. */
export function preferredMain(preferences: unknown): string | null {
	if (!preferences || typeof preferences !== 'object') return null;
	const value = (preferences as Record<string, unknown>)[MAIN_PREFERENCE];
	return typeof value === 'string' ? value : null;
}

/**
 * An account's main among these characters, which come highest score first:
 * the one its player picked when it is among them, else the first.
 */
export function mainAmong<T extends { key: string }>(
	characters: readonly T[],
	picked: string | null
): T | null {
	return characters.find((character) => character.key === picked) ?? characters[0] ?? null;
}
