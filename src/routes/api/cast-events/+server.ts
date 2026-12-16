import type { RequestHandler } from './$types';
import type { CastEvent } from '$lib/types/apiTypes';
import { classSpecAbilities } from '$lib/types/classData';
import { handleWclFightRequest } from '$lib/server/wclGraphQL';
import { apiError } from '$lib/server/apiResponses';
import { isBotUserAgent } from '$lib/bots';

const HEALER_SPECS = '"Holy", "Restoration", "Preservation", "Discipline", "Mistweaver"';

function collectHealerAbilityIds(): number[] {
	return Object.values(classSpecAbilities)
		.flatMap((classSpecs) =>
			Object.values(classSpecs).flatMap((spec) =>
				(spec.Major as { name: string; id: number }[])
					.concat(spec.Minor as { name: string; id: number }[])
					.map((ability) => ability.id)
			)
		)
		.filter((id): id is number => id !== undefined && id !== null);
}

/**
 * The Warcraft Logs filter for healer cooldown casts. The ability list is
 * static, so it is built once when the module loads, not on every request.
 */
const HEALER_FILTER = (() => {
	const ids = collectHealerAbilityIds();
	return ids.length > 0
		? `ability.id IN (${ids.join(', ')}) AND source.spec IN (${HEALER_SPECS})`
		: '';
})();

const QUERY = `
	query ResourcesBySource($code: String!, $fightID: Int!, $start: Float!, $end: Float!, $filter: String!) {
		reportData {
			report(code: $code) {
				events(
					filterExpression: $filter,
					dataType: Casts,
					fightIDs: [$fightID],
					startTime: $start,
					endTime: $end,
					hostilityType: Friendlies
				) {
					data
					nextPageTimestamp
				}
			}
		}
	}
`;

interface CastEventsData {
	reportData: {
		report: {
			events: { data: Array<{ type: string } & Record<string, unknown>> } | null;
		} | null;
	} | null;
}

/**
 * POST /api/cast-events  { fightID, code, startTime, endTime }
 *
 * Healer cooldown casts in one fight. A report Warcraft Logs does not return
 * (a mistyped or private code) answers an empty list, as boss-events does,
 * rather than failing on a null report.
 */
export const POST: RequestHandler = async ({ request }) => {
	// Crawlers and scripts would otherwise spend the site's Warcraft Logs points.
	if (isBotUserAgent(request.headers.get('user-agent'))) {
		return apiError('Not available to crawlers', 403);
	}
	return handleWclFightRequest<CastEventsData, { castEvents: CastEvent[] }>(request, {
		query: QUERY,
		operation: 'api/cast-events',
		fetchErrorMessage: 'Failed to fetch cast events from API.',
		extraVariables: () => ({ filter: HEALER_FILTER }),
		transform: (data) => ({
			castEvents: (data.reportData?.report?.events?.data ?? []).filter(
				(event) => event.type === 'cast'
			) as unknown as CastEvent[]
		})
	});
};
