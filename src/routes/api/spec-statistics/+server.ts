import type { RequestHandler } from '@sveltejs/kit';
import { getRaidDb } from '$lib/db';
import { specStatistics } from '$lib/db/schema';
import { eq, and, desc } from 'drizzle-orm';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError } from '$lib/server/logger';
import { parsePositiveId } from '$lib/server/positiveId';

export const GET: RequestHandler = async ({ url }) => {
	const encounterIdParam = url.searchParams.get('encounterId');
	const difficultyParam = url.searchParams.get('difficulty');
	const fightFilter = url.searchParams.get('fightFilter');

	if (!encounterIdParam) {
		return apiError('No encounterId provided', 400);
	}
	// "abc" would reach Postgres as NaN and fail there with a 500.
	const encounterId = parsePositiveId(encounterIdParam);
	if (encounterId === null) {
		return apiError('encounterId must be a whole number', 400);
	}
	const difficulty = difficultyParam ? parsePositiveId(difficultyParam) : null;
	if (difficultyParam && difficulty === null) {
		return apiError('difficulty must be a whole number', 400);
	}

	try {
		const database = getRaidDb();

		// Build where conditions
		const conditions = [eq(specStatistics.encounterId, encounterId)];

		if (difficulty !== null) {
			conditions.push(eq(specStatistics.difficulty, difficulty));
		}

		// Only apply fight filtering if fightFilter is provided
		if (fightFilter) {
			let fightCondition;
			if (fightFilter === 'kills_wipes') {
				// kills_only = FALSE (kills and wipes without death consideration)
				fightCondition = eq(specStatistics.killsOnly, false);
			} else if (fightFilter === 'kills_no_deaths') {
				// kills_only = TRUE AND death_filter = 'no_deaths' (kills where spec didn't die)
				fightCondition = and(
					eq(specStatistics.killsOnly, true),
					eq(specStatistics.deathFilter, 'no_deaths')
				);
			} else if (fightFilter === 'kills_all') {
				// kills_only = TRUE AND death_filter = 'all' (kills regardless of deaths)
				fightCondition = and(
					eq(specStatistics.killsOnly, true),
					eq(specStatistics.deathFilter, 'all')
				);
			}

			if (fightCondition) {
				conditions.push(fightCondition);
			}
		}

		const data = await database
			.select({
				id: specStatistics.id,
				encounter_id: specStatistics.encounterId,
				region: specStatistics.region,
				spec_icon: specStatistics.specIcon,
				difficulty: specStatistics.difficulty,
				kills_only: specStatistics.killsOnly,
				death_filter: specStatistics.deathFilter,
				avg_damage_done: specStatistics.avgDamageDone,
				avg_healing_done: specStatistics.avgHealingDone,
				avg_dps: specStatistics.avgDps,
				avg_hps: specStatistics.avgHps,
				max_damage_done: specStatistics.maxDamageDone,
				max_healing_done: specStatistics.maxHealingDone,
				max_dps: specStatistics.maxDps,
				max_hps: specStatistics.maxHps,
				min_damage_done: specStatistics.minDamageDone,
				min_healing_done: specStatistics.minHealingDone,
				min_dps: specStatistics.minDps,
				min_hps: specStatistics.minHps,
				avg_death_time: specStatistics.avgDeathTime,
				death_rate: specStatistics.deathRate,
				sample_count: specStatistics.sampleCount,
				last_updated: specStatistics.lastUpdated
			})
			.from(specStatistics)
			.where(and(...conditions))
			.orderBy(desc(specStatistics.avgDps), desc(specStatistics.avgHps));

		return apiOk(data);
	} catch (error) {
		// The full error is logged; the visitor gets a plain message, never
		// Postgres or connection details.
		return handleApiError('api/spec-statistics', error, 'Could not load the spec statistics.');
	}
};
