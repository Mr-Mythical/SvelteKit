/**
 * The recent-reports list: the API for a signed-in player, with the
 * browser's localStorage only as a fallback while the API is down. The
 * policy (401, other refusals, outages, which answer wins) lives in
 * `recentStore.ts`, shared with the recent-characters list.
 *
 * `source` says which backend the list on screen came from ('local-storage'
 * means an offline copy). `clear()` empties the list and removes the local
 * copy; call it on sign-out.
 */
import { RECENT_REPORTS_MAX } from '$lib/recentLimits';
import {
	apiRecentBackend,
	createRecentStore,
	localStorageRecentBackend,
	type RecentSource
} from './recentStore';

export interface RecentReport {
	code: string;
	timestamp: number;
	title: string;
	guild?: { name: string };
	owner: { name: string };
}

export type RecentReportsSource = RecentSource;

function createRecentReportsStore() {
	const store = createRecentStore<RecentReport>(
		apiRecentBackend<RecentReport>('/api/recent-reports', 'recentReports/api'),
		localStorageRecentBackend<RecentReport>({
			key: 'recentReports',
			max: RECENT_REPORTS_MAX,
			identity: (report) => report.code,
			scope: 'recentReports/localStorage'
		})
	);

	/**
	 * Adds a report. A report with no owner name (Warcraft Logs can leave it
	 * out) is stored under 'Unknown', as the API does, so every entry has one.
	 */
	async function addReport(
		code: string,
		title: string,
		guild: { name: string } | undefined,
		owner: { name: string } | null | undefined
	): Promise<void> {
		await store.add({
			code,
			timestamp: Date.now(),
			title,
			guild,
			owner: owner?.name ? owner : { name: 'Unknown' }
		});
	}

	return {
		subscribe: store.subscribe,
		loading: store.loading,
		source: store.source,
		init: store.init,
		addReport,
		clear: store.clear
	};
}

export const recentReports = createRecentReportsStore();
