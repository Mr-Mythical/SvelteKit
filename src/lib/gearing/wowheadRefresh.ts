/**
 * One Wowhead refreshLinks pass for many callers. refreshLinks scans the
 * whole document, and the season grid mounts hundreds of item icons at once:
 * each asking for its own pass would run hundreds of full scans in a row.
 * Every request made before the pass runs shares it.
 */
import { refreshWowheadLinks } from './wowhead';

let pending: ReturnType<typeof setTimeout> | null = null;

/**
 * Run refreshWowheadLinks once, `delayMs` after the first request that is
 * still waiting. Later requests join that pass instead of starting another.
 */
export function scheduleWowheadRefresh(delayMs = 0): void {
	if (typeof window === 'undefined' || pending != null) return;
	pending = setTimeout(() => {
		pending = null;
		refreshWowheadLinks();
	}, delayMs);
}
