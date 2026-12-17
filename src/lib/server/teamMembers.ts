import { lookupCharacterRuns } from './characterRuns';
import { memberKey, type TeamMember } from '$lib/calculations/teamPlan';
import { hiddenAmong } from '$lib/db/publicProfiles';
import { getUserDb, type UserDb } from '$lib/db/userDb';
import { characterKeyFrom } from './characterProfile';
import { logServerError } from './logger';

type CharacterRequest = { region: string; realm: string; name: string };

export interface LoadedTeam {
	/** Characters that were found, in the order given. */
	members: TeamMember[];
	/**
	 * Keys (`region:realm:name`) of characters that are not there to show:
	 * Battle.net has no such character, or its owner hid its page. The two are
	 * not told apart, so a hidden page reads like any name that isn't found.
	 *
	 * Every key in `failed` is listed here too, so a reader that only knows
	 * `missing` (the team planner, Discord /team) shows "not found" rather
	 * than waiting forever. A reader that knows `failed` checks it first.
	 */
	missing: string[];
	/**
	 * Keys whose lookup failed (Battle.net or the database did not answer).
	 * The character may well exist: ask again later rather than call it missing.
	 */
	failed: string[];
}

/**
 * The member keys (`region:realm:name`, see memberKey) among `characters`
 * whose owner hid their page, in one query. A team can name anyone's
 * character, so a team page must leave these out as every other page does.
 */
export async function hiddenTeamKeys(
	characters: CharacterRequest[],
	db: UserDb = getUserDb()
): Promise<Set<string>> {
	// The same key function the hide switch stores rows under (characterKeyFrom),
	// so a realm given as 'Tarren Mill' or "Mal'Ganis" still finds its row. Input
	// it turns down cannot name a page, so no row can hide it.
	const checked = characters.flatMap((character) => {
		const key = characterKeyFrom(character.region, character.realm, character.name);
		return key ? [{ character, key }] : [];
	});
	if (checked.length === 0) return new Set();
	const hidden = await hiddenAmong(
		checked.map(({ key }) => key),
		db
	);
	const result = new Set<string>();
	for (const { character, key } of checked) {
		if (hidden.has(`${key.region}:${key.realm}:${key.name}`)) result.add(memberKey(character));
	}
	return result;
}

/**
 * Current score and best run per dungeon for each character, looked up in
 * parallel. The hidden check runs first, so a character whose page is hidden
 * is reported as missing without a Battle.net lookup. If the hidden check
 * itself fails, nothing is looked up and every character counts as failed:
 * nothing is shown that might belong to a hidden page.
 */
export async function loadTeamMembers(
	characters: CharacterRequest[],
	opts: { db?: UserDb; hidden?: Set<string> } = {}
): Promise<LoadedTeam> {
	const members: TeamMember[] = [];
	const missing: string[] = [];
	const failed: string[] = [];

	let hidden: Set<string>;
	try {
		// A caller that has just run the hidden check passes its answer, so it is not asked twice.
		hidden = opts.hidden ?? (await hiddenTeamKeys(characters, opts.db));
	} catch (error) {
		logServerError('teamMembers', 'hidden check failed', error);
		for (const request of characters) {
			const key = memberKey(request);
			failed.push(key);
			missing.push(key);
		}
		return { members, missing, failed };
	}

	const results = await Promise.all(
		characters.map(async (request) =>
			hidden.has(memberKey(request))
				? { request, found: null }
				: { request, found: await lookupCharacterRuns(request.region, request.realm, request.name) }
		)
	);

	for (const { request, found } of results) {
		const key = memberKey(request);
		if (found === null) missing.push(key);
		else if (found.status === 'error') {
			failed.push(key);
			missing.push(key);
		} else if (found.status === 'none') missing.push(key);
		else {
			const { character } = found;
			members.push({
				region: request.region,
				realm: request.realm,
				name: character.name,
				className: character.className,
				score: character.score,
				runs: character.runs
			});
		}
	}
	return { members, missing, failed };
}
