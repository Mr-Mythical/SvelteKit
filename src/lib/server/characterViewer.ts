/**
 * What the signed-in visitor can do on a character page: owners (the
 * character is on their Battle.net roster) can hide the page and see their
 * alts; any signed-in visitor can track a score goal.
 */
import { characterPath } from '$lib/calculations/characterProfile';
import { getStoredCharacters, type StoredCharacter } from '$lib/data/myWow/userCharacters';
import { isCharacterHidden, type CharacterKey } from '$lib/db/characterSnapshots';
import { getLinkByUser } from '$lib/db/discordLinks';
import { getScoreGoalRows } from '$lib/db/scoreGoals';
import { logServerError } from './logger';
import { MAX_CHARACTER_LEVEL } from '$lib/data/season';

const MIN_ALT_LEVEL = MAX_CHARACTER_LEVEL;

export interface CharacterViewer {
	signedIn: boolean;
	owner: boolean;
	hidden: boolean;
	/** Null when none is tracked, or when the goals could not be read (see goalUnknown). */
	goal: { id: number; targetScore: number } | null;
	/**
	 * True when the goals could not be read: `goal` is then unknown, not
	 * absent, so the page should not offer to track one as if there were none.
	 */
	goalUnknown?: boolean;
	/**
	 * Null when signed out, or, for a signed-in visitor, when the Discord link
	 * could not be read: unknown, so the page should not ask them to link.
	 */
	discord: { linked: boolean; reminders: boolean } | null;
	alts: { name: string; realmName: string; className: string | null; href: string }[];
}

export function ownsCharacter(stored: StoredCharacter[], key: CharacterKey): boolean {
	return stored.some(
		(c) =>
			c.region === key.region &&
			c.realmSlug.toLowerCase() === key.realm &&
			c.characterName.toLowerCase() === key.name
	);
}

export async function getCharacterViewer(
	userId: string | null,
	key: CharacterKey
): Promise<CharacterViewer> {
	if (!userId) {
		return {
			signedIn: false,
			owner: false,
			hidden: await isCharacterHidden(key),
			goal: null,
			discord: null,
			alts: []
		};
	}

	// The hidden check and the roster (which decides `owner`) must fail
	// closed, so their errors reach the page. The goal and the Discord switch
	// are extras: when they fail the page goes on without them.
	const [stored, goals, link, hidden] = await Promise.all([
		getStoredCharacters(userId),
		getScoreGoalRows(userId).catch((error) => {
			logServerError('characterViewer', 'score goals could not be read', error);
			// Null, unlike [] (no goals): the goals are unknown.
			return null;
		}),
		getLinkByUser(userId).catch((error) => {
			logServerError('characterViewer', 'Discord link could not be read', error);
			// Undefined, unlike null (no link): the link is unknown.
			return undefined;
		}),
		isCharacterHidden(key)
	]);
	const owner = ownsCharacter(stored, key);
	const goal = goals?.find(
		(g) => g.region === key.region && g.realm === key.realm && g.characterName === key.name
	);

	return {
		signedIn: true,
		owner,
		hidden,
		goal: goal ? { id: goal.id, targetScore: goal.targetScore } : null,
		...(goals === null ? { goalUnknown: true } : {}),
		discord:
			link === undefined
				? null
				: link
					? { linked: true, reminders: link.remindersEnabled }
					: { linked: false, reminders: false },
		alts: owner
			? stored
					.filter(
						(c) =>
							c.level >= MIN_ALT_LEVEL &&
							!(
								c.region === key.region &&
								c.realmSlug.toLowerCase() === key.realm &&
								c.characterName.toLowerCase() === key.name
							)
					)
					.sort((a, b) => b.level - a.level || a.characterName.localeCompare(b.characterName))
					.map((c) => ({
						name: c.characterName,
						realmName: c.realmName,
						className: c.className,
						href: characterPath(c.region, c.realmSlug, c.characterName)
					}))
			: []
	};
}
