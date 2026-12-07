import type { PageServerLoad } from './$types';
import { isTitleRegion } from '$lib/calculations/titleCutoff';
import { regionForVisitor } from '$lib/calculations/mythicWeek';
import { loadWeekSummary } from '$lib/server/weekSummary';

export const load: PageServerLoad = async ({ url, platform, request }) => {
	const asked = url.searchParams.get('region')?.toLowerCase() ?? '';
	const region = isTitleRegion(asked)
		? asked
		: regionForVisitor(
				platform?.cf?.country ?? request.headers.get('cf-ipcountry'),
				platform?.cf?.continent
			);
	return { summary: await loadWeekSummary(region) };
};
