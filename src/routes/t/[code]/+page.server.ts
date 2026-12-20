import { error, redirect } from '@sveltejs/kit';
import { env } from '$lib/server/privateEnv';
import type { PageServerLoad } from './$types';
import { discordInstallUrl } from '$lib/server/discord/api';
import { getSavedTeam } from '$lib/db/savedTeams';
import { teamPath, teamSummary, type SavedTeam } from '$lib/calculations/savedTeam';
import { memberKey, parseMemberKey } from '$lib/calculations/teamPlan';
import { hiddenTeamKeys } from '$lib/server/teamMembers';
import { logServerError } from '$lib/server/logger';

/**
 * The members a visitor who is not the team's owner may see. A team can name
 * anyone's character, and the page puts member names in its title, its
 * description and the planner, so characters whose owner hid their page are
 * left out, as on every other page. A key that does not parse cannot be
 * checked, so it is left out too. If the check fails, nobody is shown rather
 * than someone who might be hidden.
 */
async function visibleMembers(members: string[]): Promise<string[]> {
	const parsed = members.map((raw) => ({ raw, character: parseMemberKey(raw) }));
	const characters = parsed.flatMap(({ character }) => (character ? [character] : []));
	const hidden = await hiddenTeamKeys(characters).catch((cause) => {
		logServerError('t/[code]', 'hidden check failed', cause);
		return null;
	});
	if (!hidden) return [];
	// Compared by the parsed key, which is what hiddenTeamKeys returns, so a
	// stored key in other case or Unicode form cannot slip past.
	return parsed.flatMap(({ raw, character }) =>
		character && !hidden.has(memberKey(character)) ? [raw] : []
	);
}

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
	const owner = !!session?.user?.id && session.user.id === team.userId;
	// Filtered before teamSummary, so nothing built from the summary can name a
	// hidden character. The owner made the team and sees it whole.
	const members = owner ? team.members : await visibleMembers(team.members);
	return {
		team: teamSummary({ ...team, members }),
		owner,
		discordInstallUrl: discordInstallUrl(env.DISCORD_APPLICATION_ID)
	};
};
