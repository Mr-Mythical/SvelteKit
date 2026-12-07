import type { RequestHandler } from './$types';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError } from '$lib/server/logger';
import { requireSession } from '$lib/server/requireSession';
import { createSavedTeam, listSavedTeams } from '$lib/db/savedTeams';
import {
	cleanLevel,
	cleanMembers,
	cleanTeamName,
	MAX_SAVED_TEAMS,
	TEAM_NAME_MAX,
	teamSummary
} from '$lib/calculations/savedTeam';

/** GET /api/teams: the signed-in user's saved teams, most recently changed first. */
export const GET: RequestHandler = async ({ locals }) => {
	const auth = await requireSession(locals);
	if ('response' in auth) return auth.response;
	try {
		const teams = await listSavedTeams(auth.session.user.id);
		return apiOk({ teams: teams.map(teamSummary) });
	} catch (error) {
		return handleApiError('api/teams', error, 'Could not load your teams');
	}
};

/** POST /api/teams { name, members, level }: save a team under a new short link. */
export const POST: RequestHandler = async ({ locals, request }) => {
	const auth = await requireSession(locals);
	if ('response' in auth) return auth.response;

	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	const name = cleanTeamName(body?.name);
	const members = cleanMembers(body?.members);
	const level = cleanLevel(body?.level ?? null);
	if (!name) return apiError(`Give the team a name of up to ${TEAM_NAME_MAX} characters`, 400);
	if (!members) return apiError('Add one to five characters', 400);
	if (level === undefined) return apiError('Invalid key level', 400);

	try {
		const team = await createSavedTeam(auth.session.user.id, { name, members, level });
		if (team === 'limit-reached') {
			return apiError(`You can save up to ${MAX_SAVED_TEAMS} teams. Delete one first.`, 409);
		}
		return apiOk(teamSummary(team), 201);
	} catch (error) {
		return handleApiError('api/teams', error, 'Could not save the team');
	}
};
