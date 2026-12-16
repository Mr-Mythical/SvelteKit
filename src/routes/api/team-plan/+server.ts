import type { RequestHandler } from './$types';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { loadTeamMembers, type LoadedTeam } from '$lib/server/teamMembers';
import { MAX_TEAM_SIZE, memberKey, parseMemberKey } from '$lib/calculations/teamPlan';

export type TeamPlanResponse = LoadedTeam;

/**
 * GET /api/team-plan?m=eu:tarren-mill:thrall&m=us:area-52:jaina
 *
 * Current score and best run per dungeon for up to five characters. The
 * client turns this into a ranking with `teamGainsAtLevel`.
 *
 * A full answer is kept for five minutes. The adapter's worker stores any
 * public response in Cloudflare's edge cache under the request URL (s-maxage
 * sets how long), so a repeat of the same team costs no Battle.net or
 * Raider.IO lookups. An answer where a lookup failed is not kept anywhere:
 * Retry has to ask again rather than get the same failure back.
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

	const team = await loadTeamMembers(unique);
	setHeaders({
		'cache-control': team.failed.length > 0 ? 'no-store' : 'public, max-age=300, s-maxage=300'
	});
	return apiOk<TeamPlanResponse>(team);
};
