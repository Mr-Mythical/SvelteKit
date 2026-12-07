import { error, redirect } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import type { PageServerLoad } from './$types';
import { discordInstallUrl } from '$lib/server/discord/api';
import { getSavedTeam } from '$lib/db/savedTeams';
import { teamPath, teamSummary, type SavedTeam } from '$lib/calculations/savedTeam';
import { logServerError } from '$lib/server/logger';

/** A saved team's short link. Anyone with the link sees the team; only its owner can change it. */
export const load: PageServerLoad = async ({ params, parent, depends }) => {
	depends('app:saved-team');
	const code = params.code.toLowerCase();
	if (code !== params.code) redirect(301, teamPath(code));

	let team: SavedTeam | null;
	try {
		team = await getSavedTeam(code);
	} catch (cause) {
		logServerError('t/[code]', 'saved team failed', cause);
		error(503, 'Could not load this team. Try again shortly.');
	}
	if (!team) error(404, 'No team at this link. It may have been deleted.');

	const { session } = await parent();
	return {
		team: teamSummary(team),
		owner: !!session?.user?.id && session.user.id === team.userId,
		discordInstallUrl: discordInstallUrl(env.DISCORD_APPLICATION_ID)
	};
};
