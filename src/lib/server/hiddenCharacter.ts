/**
 * The hidden-page rule for API routes that show a character: a character
 * whose owner hid its page is shown to nobody but that owner.
 */
import { ownsCharacter } from '$lib/server/characterViewer';
import { getStoredCharacters } from '$lib/data/myWow/userCharacters';
import { isCharacterHidden, type CharacterKey } from '$lib/db/characterSnapshots';
import { getUserDb } from '$lib/db/userDb';

/** The signed-in user's id from SvelteKit's locals, or null when signed out. */
export async function sessionUserId(locals: App.Locals): Promise<string | null> {
	const session = await (locals.auth?.() ?? locals.getSession?.());
	return session?.user?.id ?? null;
}

/**
 * True when the character's page is hidden and the visitor does not own it.
 * The session and roster are only read for a hidden character, so a public
 * character costs one query. Errors are thrown: callers fail closed.
 */
export async function hiddenFromVisitor(
	key: CharacterKey,
	visitorId: () => Promise<string | null>
): Promise<boolean> {
	// One client for both queries of this request.
	const db = getUserDb();
	if (!(await isCharacterHidden(key, db))) return false;
	const userId = await visitorId();
	return !userId || !ownsCharacter(await getStoredCharacters(userId, db), key);
}
