import type { PageServerLoad } from './$types';
import { loadDpsValidation } from '$lib/server/dpsValidation';
import { loadDashboard } from '$lib/server/dashboard';
import type { Dashboard } from '$lib/account/types';
import { logServerError } from '$lib/server/logger';

export const load: PageServerLoad = async ({ platform, parent, depends }) => {
	depends('app:dashboard');
	const [{ session }, validation] = await Promise.all([parent(), loadDpsValidation(platform)]);
	const userId = session?.user?.id;

	return {
		validation: validation
			? {
					upgrade_picks_pct: validation.overall.upgrade_picks_pct,
					upgrade_size_error_pct: validation.overall.upgrade_size_error_pct,
					dps_read_error_pct: validation.overall.dps_read_error_pct,
					spec_count: validation.overall.spec_count,
					checked_label: validation.checked_label
				}
			: null,
		// Streamed: the page renders at once and the dashboard fills in.
		dashboard: userId
			? loadDashboard(userId).catch((error): Dashboard | null => {
					logServerError('home', 'dashboard load failed', error);
					return null;
				})
			: null
	};
};
