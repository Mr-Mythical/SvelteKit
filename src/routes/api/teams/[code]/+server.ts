import type { RequestHandler } from './$types';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError } from '$lib/server/logger';
import { requireSession } from '$lib/server/requireSession';
import { parseJsonBody } from '$lib/server/requestBody';
import { deleteSavedTeam, updateSavedTeam, type TeamInput } from '$lib/db/savedTeams';
import {
	cleanLevel,
	cleanMembers,
	cleanTeamName,
	TEAM_NAME_MAX
} from '$lib/calculations/savedTeam';

const NOT_YOURS = 'No team of yours at this link';

/** Only an object can hold changes; `'name' in "abc"` would throw a TypeError. */
function asObject(body: unknown): Record<string, unknown> | null {
	return body && typeof body === 'object' && !Array.isArray(body)
		? (body as Record<string, unknown>)
		: null;
}

/** PATCH /api/teams/<code> { name?, members?, level? }: change an owned team. */
export const PATCH: RequestHandler = async ({ locals, params, request }) => {
	const auth = await requireSession(locals);
	if ('response' in auth) return auth.response;

	const body = await parseJsonBody(request, asObject);
	if (body instanceof Response) return body;
	const changes: Partial<TeamInput> = {};
	if ('name' in body) {
		const name = cleanTeamName(body.name);
		if (!name) return apiError(`Give the team a name of up to ${TEAM_NAME_MAX} characters`, 400);
		changes.name = name;
	}
	if ('members' in body) {
		const members = cleanMembers(body.members);
		if (!members) return apiError('Add one to five characters', 400);
		changes.members = members;
	}
	if ('level' in body) {
		const level = cleanLevel(body.level);
		if (level === undefined) return apiError('Invalid key level', 400);
		changes.level = level;
	}
	if (Object.keys(changes).length === 0) return apiError('Nothing to change', 400);

	try {
		const updated = await updateSavedTeam(auth.session.user.id, params.code, changes);
		return updated ? apiOk({ ok: true }) : apiError(NOT_YOURS, 404);
	} catch (error) {
		return handleApiError('api/teams/[code]', error, 'Could not save the team');
	}
};

/** DELETE /api/teams/<code>: remove an owned team and its short link. */
export const DELETE: RequestHandler = async ({ locals, params }) => {
	const auth = await requireSession(locals);
	if ('response' in auth) return auth.response;
	try {
		const removed = await deleteSavedTeam(auth.session.user.id, params.code);
		return removed ? apiOk({ ok: true }) : apiError(NOT_YOURS, 404);
	} catch (error) {
		return handleApiError('api/teams/[code]', error, 'Could not delete the team');
	}
};
