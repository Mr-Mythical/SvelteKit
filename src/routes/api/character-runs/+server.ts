import type { RequestHandler } from './$types';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError } from '$lib/server/logger';
import { lookupCharacterSeason } from '$lib/server/characterRuns';
import { dungeonTimerMs } from '$lib/server/seasonProfile';
import { dungeons, type Run } from '$lib/types/dungeons';
import { characterKeyFrom } from '$lib/server/characterProfile';
import { hiddenFromVisitor, sessionUserId } from '$lib/server/hiddenCharacter';
import { isRegion } from '$lib/calculations/regions';
import { isBotUserAgent } from '$lib/bots';

const SHORT_NAMES = new Map(dungeons.map((d) => [d.value, d.short_name]));

/**
 * GET /api/character-runs?name=&region=&realm=
 *
 * A character's best run per dungeon this season from Battle.net, highest
 * score first, for the calculator's import. No runs this season (or no such
 * character) is an empty list; 502 when Battle.net doesn't answer.
 *
 * A character whose owner hid its page answers like an unknown character
 * (no runs) to everyone but the owner, so the calculator, goal tracker and
 * team planner show no more than the page does. 503 when that check cannot
 * be made: nothing is shown then. Crawlers and scripts get 403.
 */
export const GET: RequestHandler = async ({ url, request, locals }) => {
	// Crawlers and scripts would otherwise spend the site's Battle.net budget.
	if (isBotUserAgent(request.headers.get('user-agent'))) {
		return apiError('Not available to crawlers', 403);
	}
	const name = url.searchParams.get('name')?.trim();
	const region = url.searchParams.get('region')?.toLowerCase().trim();
	const realm = url.searchParams.get('realm')?.trim();
	if (!name || !region || !realm || !isRegion(region)) {
		return apiError('Missing or invalid name/region/realm', 400);
	}
	// The same key the character page uses, so a hidden page is found here
	// however the realm was spelt. No key means no character can match.
	const key = characterKeyFrom(region, realm, name);
	if (!key) return apiOk({ runs: [] });

	// Checked before Battle.net, so a hidden character costs no Battle.net calls.
	try {
		if (await hiddenFromVisitor(key, () => sessionUserId(locals))) {
			return apiOk({ runs: [] });
		}
	} catch (error) {
		return handleApiError(
			'api/character-runs',
			error,
			'Could not load this character. Try again shortly.',
			503
		);
	}

	try {
		const { result } = await lookupCharacterSeason(key.region, key.realm, key.name);
		if (result.status === 'error') return apiError('Battle.net is not responding right now', 502);
		const runs: Run[] = (result.status === 'ok' ? result.profile.runs : []).map((run) => ({
			dungeon: run.dungeon,
			short_name: SHORT_NAMES.get(run.dungeon) ?? '',
			mythic_level: run.mythic_level,
			par_time_ms: dungeonTimerMs(null, run.dungeon) ?? 0,
			num_keystone_upgrades: run.num_keystone_upgrades,
			score: run.score
		}));
		runs.sort((a, b) => b.score - a.score);
		return apiOk({ runs });
	} catch (error) {
		return handleApiError('api/character-runs', error, 'Failed to fetch runs');
	}
};
