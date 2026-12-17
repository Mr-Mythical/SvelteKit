import type { RequestHandler } from './$types';
import type { Series } from '$lib/types/apiTypes';
import { handleWclFightRequest } from '$lib/server/wclGraphQL';

const QUERY = `
	query DamageTakenSeries($code: String!, $fightID: Int!, $start: Float!, $end: Float!) {
		reportData {
			report(code: $code) {
				graph(
					dataType: DamageTaken,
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
interface DamageGraphData {
	reportData: {
		report: { graph: { data?: { series?: Series[] } | null } | null } | null;
	} | null;
}

function seriesOf(data: DamageGraphData): Series[] {
	return data.reportData?.report?.graph?.data?.series ?? [];
}

export const POST: RequestHandler = ({ request, platform }) =>
	handleWclFightRequest<DamageGraphData, { seriesData: Series[] }>(request, {
		query: QUERY,
		operation: 'api/damage-events',
		fetchErrorMessage: 'Failed to fetch damage data from API.',
		platform,
		transform: (data) => ({
			seriesData: seriesOf(data).filter((s) => s.name === 'Total')
		})
	});
