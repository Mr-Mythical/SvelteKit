import { replaceState } from '$app/navigation';

/**
 * Changing the address bar without a navigation. SvelteKit applies such a
 * change a moment later, not at once. Two parts of a page that each rewrite
 * their own parameters (the calculator and the team planner) would then both
 * start from the old address, and the second would undo the first. So both
 * start from `latestUrl()`, which includes a change still on its way.
 */
let pending: URL | null = null;

/** The address as it is, or as it will be once a change on its way has landed. */
export function latestUrl(): URL {
	return new URL(pending ?? window.location.href);
}

/** Puts `url` in the address bar. Rejects when SvelteKit refuses it. */
export async function replaceUrl(url: string | URL): Promise<void> {
	const target = new URL(url, window.location.href);
	pending = target;
	try {
		await replaceState(target.pathname + target.search + target.hash, {});
	} finally {
		// A later change may be on its way by now; that one stays.
		if (pending === target) pending = null;
	}
}
