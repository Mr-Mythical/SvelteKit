import type { PageServerLoad } from './$types';
import { listSavedTeams } from '$lib/db/savedTeams';
import { teamSummary, type SavedTeamSummary } from '$lib/calculations/savedTeam';
import { logServerError } from '$lib/server/logger';

/** The visitor's saved teams, most recently changed first. */
export const load: PageServerLoad = async ({ parent }) => {
	const { session } = await parent();
	const userId = session?.user?.id;
	if (!userId) return { savedTeams: [] as SavedTeamSummary[] };
	try {
		const teams = await listSavedTeams(userId);
		return { savedTeams: teams.map(teamSummary) };
	} catch (error) {
		logServerError('team', 'saved teams failed', error);
		return { savedTeams: [] as SavedTeamSummary[] };
	}
};
