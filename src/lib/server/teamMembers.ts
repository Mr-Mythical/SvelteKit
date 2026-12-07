import { fetchCharacterRuns } from './characterRuns';
import { memberKey, type TeamMember } from '$lib/calculations/teamPlan';

export interface LoadedTeam {
	/** Characters that were found, in the order given. */
	members: TeamMember[];
	/** Keys (`region:realm:name`) that could not be loaded. */
	missing: string[];
}

/** Current score and best run per dungeon for each character, looked up in parallel. */
export async function loadTeamMembers(
	characters: { region: string; realm: string; name: string }[]
): Promise<LoadedTeam> {
	const results = await Promise.all(
		characters.map(async (request) => ({
			request,
			character: await fetchCharacterRuns(request.region, request.realm, request.name)
		}))
	);

	const members: TeamMember[] = [];
	const missing: string[] = [];
	for (const { request, character } of results) {
		if (!character) {
			missing.push(memberKey(request));
			continue;
		}
		members.push({
			region: request.region,
			realm: request.realm,
			name: character.name,
			className: character.className,
			score: character.score,
			runs: character.runs
		});
	}
	return { members, missing };
}
