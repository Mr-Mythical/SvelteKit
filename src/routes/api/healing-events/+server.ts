import type { RequestHandler } from './$types';
import type { Series } from '$lib/types/apiTypes';
import { handleWclFightRequest } from '$lib/server/wclGraphQL';

const QUERY = `
	query GetHealingSeries($code: String!, $fightID: Int!, $start: Float!, $end: Float!) {
		reportData {
			report(code: $code) {
				graph(
					dataType: Healing,
					fightIDs: [$fightID],
					startTime: $start,
					endTime: $end,
					hostilityType: Friendlies
				)
			}
		}
	}
`;

/**
 * Warcraft Logs answers a null report (and can leave out the graph) for a
 * report it will not show, so every level is read as optional.
 */
interface HealingGraphData {
	reportData: {
		report: { graph: { data?: { series?: Series[] } | null } | null } | null;
	} | null;
}

function seriesOf(data: HealingGraphData): Series[] {
	return data.reportData?.report?.graph?.data?.series ?? [];
}

export const POST: RequestHandler = ({ request, platform }) =>
	handleWclFightRequest<HealingGraphData, { seriesData: Series[] }>(request, {
		query: QUERY,
		operation: 'api/healing-events',
		fetchErrorMessage: 'Failed to fetch healing data from API.',
		platform,
		transform: (data) => ({ seriesData: seriesOf(data) })
	});
