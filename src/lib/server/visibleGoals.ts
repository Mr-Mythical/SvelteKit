/**
 * The hidden-page rule for score goals, shared by the website (the goals API
 * and the calculator) and Discord, so a goal is shown in the same places
 * everywhere.
 */
import { getStoredCharacters } from '$lib/data/myWow/userCharacters';
import { hiddenAmong } from '$lib/db/publicProfiles';
import { characterKeyFrom } from '$lib/server/characterProfile';
import { ownsCharacter } from '$lib/server/characterViewer';

/** The part of a goal that names its character. */
interface GoalCharacter {
	region: string;
	realm: string;
	characterName: string;
}

/**
 * The goals the user may see: a goal on a character whose owner hid its page
 * is left out unless the user owns that character, as a hidden page is never
 * shown to anyone else. That includes goals saved before the page was hidden.
 * Both checks fail closed (they throw), so nothing of a hidden character is
 * shown when they can't be made.
 */
export async function visibleGoals<T extends GoalCharacter>(
	userId: string,
	rows: T[]
): Promise<T[]> {
	const keyed = rows.map((row) => ({
		row,
		key: characterKeyFrom(row.region, row.realm, row.characterName)
	}));
	const keys = keyed.flatMap(({ key }) => (key ? [key] : []));
	if (keys.length === 0) return rows;
	const hidden = await hiddenAmong(keys);
	const isHidden = (key: (typeof keyed)[number]['key']) =>
		key !== null && hidden.has(`${key.region}:${key.realm}:${key.name}`);
	if (!keyed.some(({ key }) => isHidden(key))) return rows;
	// Only read the roster when a goal is on a hidden character.
	const stored = await getStoredCharacters(userId);
	return keyed
		.filter(({ key }) => !isHidden(key) || ownsCharacter(stored, key!))
		.map(({ row }) => row);
}
