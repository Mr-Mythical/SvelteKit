import type { RequestHandler } from './$types';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { fetchCharacterRuns } from '$lib/server/characterRuns';
import {
	MAX_TEAM_SIZE,
	memberKey,
	parseMemberKey,
	type TeamMember
} from '$lib/calculations/teamPlan';

export interface TeamPlanResponse {
	members: TeamMember[];
	/** Keys (`region:realm:name`) that could not be loaded. */
	missing: string[];
}

/**
 * GET /api/team-plan?m=eu:tarren-mill:thrall&m=us:area-52:jaina
 *
 * Current score and best run per dungeon for up to five characters. The
 * client turns this into a ranking with `teamGainsAtLevel`.
 */
export const GET: RequestHandler = async ({ url, setHeaders }) => {
	const raw = url.searchParams.getAll('m');
	if (raw.length === 0) return apiError('Add at least one character', 400);
	if (raw.length > MAX_TEAM_SIZE) {
		return apiError(`A team has at most ${MAX_TEAM_SIZE} characters`, 400);
	}

	const parsed = raw.map(parseMemberKey);
	if (parsed.some((p) => p === null)) return apiError('Invalid character', 400);
	const unique = Array.from(new Map(parsed.map((p) => [memberKey(p!), p!])).values());

	const results = await Promise.all(
		unique.map(async (m) => ({
			key: memberKey(m),
			request: m,
			character: await fetchCharacterRuns(m.region, m.realm, m.name)
		}))
	);

	const members: TeamMember[] = [];
	const missing: string[] = [];
	for (const { key, request, character } of results) {
		if (!character) {
			missing.push(key);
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

	setHeaders({ 'cache-control': 'public, max-age=300, s-maxage=300' });
	return apiOk<TeamPlanResponse>({ members, missing });
};
