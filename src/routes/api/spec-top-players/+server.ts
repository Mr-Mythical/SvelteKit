import type { RequestHandler } from '@sveltejs/kit';
import { getRaidDb } from '$lib/db';
import { specPerformance } from '$lib/db/schema';
import { eq, desc, and, type SQL } from 'drizzle-orm';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError } from '$lib/server/logger';
import { parsePositiveId } from '$lib/server/positiveId';

/**
 * The fight filters, read as /api/top-players and /api/spec-statistics read
 * them: 'kills_wipes' (kills and wipes) and 'all' are every fight. The
 * default is kills only, so wipes never rank beside kills unasked.
 */
const FIGHT_FILTERS = new Set(['kills_all', 'kills_wipes', 'kills_no_deaths', 'all']);
const METRICS = new Set(['dps', 'hps']);

export const GET: RequestHandler = async ({ url }) => {
	try {
		const encounterIdParam = url.searchParams.get('encounterId');
		const specIcon = url.searchParams.get('specIcon');
		const difficultyParam = url.searchParams.get('difficulty');
		const fightFilter = url.searchParams.get('fightFilter') || 'kills_all';
		const metric = url.searchParams.get('metric') || 'dps';

		if (!encounterIdParam || !specIcon) {
			return apiError('encounterId and specIcon are required', 400);
		}
		// "abc" would reach Postgres as NaN and fail there with a 500.
		const encounterId = parsePositiveId(encounterIdParam);
		if (encounterId === null) return apiError('encounterId must be a whole number', 400);
		const difficulty = difficultyParam ? parsePositiveId(difficultyParam) : null;
		if (difficultyParam && difficulty === null) {
			return apiError('difficulty must be a whole number', 400);
		}
		if (!FIGHT_FILTERS.has(fightFilter)) return apiError('Invalid fightFilter', 400);
		if (!METRICS.has(metric)) return apiError('Invalid metric', 400);

		const database = getRaidDb();

		const whereConditions: (SQL | undefined)[] = [
			eq(specPerformance.encounterId, encounterId),
			eq(specPerformance.specIcon, specIcon)
		];

		if (difficulty !== null) {
			whereConditions.push(eq(specPerformance.difficulty, difficulty));
		}

		if (fightFilter === 'kills_no_deaths') {
			whereConditions.push(eq(specPerformance.isKill, true));
			whereConditions.push(eq(specPerformance.deathCount, 0));
		} else if (fightFilter === 'kills_all') {
			whereConditions.push(eq(specPerformance.isKill, true));
		}

		const orderColumn = metric === 'hps' ? specPerformance.hps : specPerformance.dps;

		const query = database
			.select({
				id: specPerformance.id,
				player_name: specPerformance.playerName,
				dps: specPerformance.dps,
				hps: specPerformance.hps,
				damage_done: specPerformance.damageDone,
				healing_done: specPerformance.healingDone,
				report_code: specPerformance.reportCode,
				fight_id: specPerformance.fightId
			})
			.from(specPerformance)
			.where(and(...whereConditions))
			.orderBy(desc(orderColumn))
			.limit(5);

		const data = await query;

		const result = data.map((r) => ({
			player_name: r.player_name,
			value: metric === 'hps' ? (r.hps ?? 0) : (r.dps ?? 0),
			damage_done: r.damage_done ?? 0,
			healing_done: r.healing_done ?? 0,
			report_url: `https://www.warcraftlogs.com/reports/${r.report_code}#fight=${r.fight_id}`
		}));

		return apiOk(result);
	} catch (error) {
		return handleApiError('api/spec-top-players', error, 'Failed to fetch top players');
	}
};
