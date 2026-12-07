import type { RequestHandler } from './$types';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError } from '$lib/server/logger';
import { lookupCharacterSeason } from '$lib/server/characterRuns';
import { dungeonTimerMs } from '$lib/server/seasonProfile';
import { dungeons, type Run } from '$lib/types/dungeons';

const REGIONS = new Set(['us', 'eu', 'kr', 'tw']);
const SHORT_NAMES = new Map(dungeons.map((d) => [d.value, d.short_name]));

/**
 * GET /api/character-runs?name=&region=&realm=
 *
 * A character's best run per dungeon this season from Battle.net, highest
 * score first, for the calculator's import. No runs this season (or no such
 * character) is an empty list; 502 when Battle.net doesn't answer.
 */
export const GET: RequestHandler = async ({ url }) => {
	const name = url.searchParams.get('name')?.trim();
	const region = url.searchParams.get('region')?.toLowerCase().trim();
	const realm = url.searchParams.get('realm')?.trim();
	if (!name || !region || !realm || !REGIONS.has(region)) {
		return apiError('Missing or invalid name/region/realm', 400);
	}

	try {
		const { result } = await lookupCharacterSeason(region, realm, name);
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
