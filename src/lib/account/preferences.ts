/** What a player picked for their account, kept in user_profiles.preferences. */

/** Key in user_profiles.preferences: the main character's `region:realm:name`. */
export const MAIN_PREFERENCE = 'mainCharacter';

/** The main character a player picked, as `region:realm:name`. */
export function preferredMain(preferences: unknown): string | null {
	if (!preferences || typeof preferences !== 'object') return null;
	const value = (preferences as Record<string, unknown>)[MAIN_PREFERENCE];
	return typeof value === 'string' ? value : null;
}
