import type { RequestHandler } from '@sveltejs/kit';
import { getRaidDb } from '$lib/db';
import { healerCompositions, encounters } from '$lib/db/schema';
import { eq, gte, lte, desc, and, inArray, count, sql, type SQL } from 'drizzle-orm';
import type { BrowsedLog, BrowseLogsResponse } from '$lib/types/apiTypes';
import { bosses as bossList, currentSeasonBosses } from '$lib/types/bossData';
import { apiOk } from '$lib/server/apiResponses';
import { handleApiError } from '$lib/server/logger';
import { parseJsonBody } from '$lib/server/requestBody';

const DEFAULT_LIMIT = 10;
/** Rows a page may ask for; more would only cost CPU and bandwidth. */
const MAX_LIMIT = 50;
/** Far beyond any real season's logs; keeps the offset a sane number. */
const MAX_PAGE = 10_000;
/** A fight has at most a handful of healers, and spec names are short. */
const MAX_SPECS = 10;
const MAX_SPEC_LEN = 64;
const MAX_INT = 2_147_483_647;
/**
 * The longest fight filter accepted, in seconds (a day). Durations arrive in
 * seconds and are turned into milliseconds for the query, so this also keeps
 * that product well inside a Postgres integer.
 */
const MAX_DURATION_SECONDS = 86_400;

/** The checked request: every value is safe to hand to the query as is. */
interface BrowseQuery {
	bossId: number | null;
	/** Shortest fight to keep, in whole seconds (the page sends seconds). */
	minDuration: number | null;
	/** Longest fight to keep, in whole seconds. */
	maxDuration: number | null;
	healerSpecs: string[];
	page: number;
	limit: number;
}

function isWholeNumber(value: unknown, min: number, max: number): value is number {
	return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

/**
 * An optional whole number: absent, null or 0 means "no filter", as the page
 * has always sent it. Returns undefined when the value is not acceptable.
 */
function optionalWhole(value: unknown, max = MAX_INT): number | null | undefined {
	if (value === undefined || value === null || value === 0) return null;
	return isWholeNumber(value, 1, max) ? value : undefined;
}

/** Validate the POST body (BrowseLogsParams). Returns null when malformed. */
function parseBrowseQuery(body: unknown): BrowseQuery | null {
	if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
	const raw = body as Record<string, unknown>;

	const bossId = optionalWhole(raw.bossId);
	const minDuration = optionalWhole(raw.minDuration, MAX_DURATION_SECONDS);
	const maxDuration = optionalWhole(raw.maxDuration, MAX_DURATION_SECONDS);
	if (bossId === undefined || minDuration === undefined || maxDuration === undefined) return null;

	let healerSpecs: string[] = [];
	if (raw.healerSpecs !== undefined && raw.healerSpecs !== null) {
		if (!Array.isArray(raw.healerSpecs) || raw.healerSpecs.length > MAX_SPECS) return null;
		if (
			!raw.healerSpecs.every(
				(spec) => typeof spec === 'string' && spec.length > 0 && spec.length <= MAX_SPEC_LEN
			)
		) {
			return null;
		}
		healerSpecs = raw.healerSpecs as string[];
	}

	const page = raw.page === undefined || raw.page === null ? 1 : raw.page;
	const limit = raw.limit === undefined || raw.limit === null ? DEFAULT_LIMIT : raw.limit;
	if (!isWholeNumber(page, 1, MAX_PAGE) || !isWholeNumber(limit, 1, MAX_LIMIT)) return null;

	return { bossId, minDuration, maxDuration, healerSpecs, page, limit };
}

/**
 * POST /api/browse-logs
 *
 * One page of stored healer compositions (newest first) for a boss, or for
 * every boss of the current season, optionally narrowed by fight length and by
 * healer specs that must all be present. minDuration and maxDuration are in
 * seconds (at most a day). Filtering, counting and paging all
 * happen in the database, so a request costs the same however many logs the
 * season has.
 */
export const POST: RequestHandler = async ({ request }) => {
	const params = await parseJsonBody(request, parseBrowseQuery);
	if (params instanceof Response) return params;

	try {
		const whereConditions: SQL[] = [];
		if (params.bossId !== null) {
			whereConditions.push(eq(healerCompositions.encounterId, params.bossId));
		} else {
			const currentEncounterIds = currentSeasonBosses().map((boss) => boss.id);
			whereConditions.push(inArray(healerCompositions.encounterId, currentEncounterIds));
		}
		// fight_duration is stored in milliseconds; the filters arrive in seconds.
		if (params.minDuration !== null) {
			whereConditions.push(gte(healerCompositions.fightDuration, params.minDuration * 1000));
		}
		if (params.maxDuration !== null) {
			whereConditions.push(lte(healerCompositions.fightDuration, params.maxDuration * 1000));
		}
		if (params.healerSpecs.length > 0) {
			// spec_icons is a jsonb array: @> keeps fights that have every asked-for spec.
			whereConditions.push(
				sql`${healerCompositions.specIcons} @> ${JSON.stringify(params.healerSpecs)}::jsonb`
			);
		}
		const where = and(...whereConditions);

		const db = getRaidDb();
		// The live DB stores report_code/fight_id/encounter_id/region directly on
		// healer_compositions (no separate unified_reports table), so we sort by
		// last_updated as a recency proxy and leave guild_name/start_time empty.
		// The id breaks ties, so a row never shows on two pages.
		const [rows, [{ total }]] = await Promise.all([
			db
				.select({
					reportCode: healerCompositions.reportCode,
					fightId: healerCompositions.fightId,
					encounterId: healerCompositions.encounterId,
					encounterName: encounters.encounterName,
					lastUpdated: healerCompositions.lastUpdated,
					fightDuration: healerCompositions.fightDuration,
					specIcons: healerCompositions.specIcons
				})
				.from(healerCompositions)
				.innerJoin(encounters, eq(healerCompositions.encounterId, encounters.encounterId))
				.where(where)
				.orderBy(desc(healerCompositions.lastUpdated), desc(healerCompositions.id))
				.limit(params.limit)
				.offset((params.page - 1) * params.limit),
			// encounter_id is a non-null foreign key to encounters, so the join
			// above drops no rows and the count can skip it.
			db.select({ total: count() }).from(healerCompositions).where(where)
		]);

		const logs: BrowsedLog[] = rows.map((row) => {
			const bossData = bossList.find((b) => b.id === row.encounterId);
			const startMs = row.lastUpdated != null ? row.lastUpdated.getTime() : 0;
			const durationMs = row.fightDuration ?? 0;
			return {
				log_code: row.reportCode,
				title: row.encounterName || `Report: ${row.reportCode}`,
				boss_name: bossData ? bossData.name : row.encounterName || 'Unknown Boss',
				duration_seconds: Math.floor(durationMs / 1000),
				healer_composition: Array.isArray(row.specIcons) ? row.specIcons : [],
				log_url: `https://www.warcraftlogs.com/reports/${row.reportCode}#fight=${row.fightId}`,
				fight_id: row.fightId,
				start_time: startMs,
				end_time: startMs + durationMs
			};
		});

		const responsePayload: BrowseLogsResponse = {
			logs,
			total,
			page: params.page,
			limit: params.limit
		};
		return apiOk(responsePayload);
	} catch (error) {
		return handleApiError('api/browse-logs', error, 'Could not load the logs.');
	}
};
