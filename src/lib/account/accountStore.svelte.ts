/**
 * The signed-in account's characters, teams and guilds, loaded on first need
 * (the profile menu is hovered, focused or opened, or a page such as /week
 * mounts) and shared by every component on the page that shows it.
 * Browser only: nothing is loaded during server rendering.
 */
import type { AccountSummary } from './types';

/** Reload when a menu opens and the data is older than this. */
const FRESH_MS = 60_000;

let summary = $state<AccountSummary | null>(null);
let status = $state<'idle' | 'loading' | 'ready' | 'error'>('idle');
let loadedAt = 0;
let pending: Promise<void> | null = null;
/** Identifies the request in `pending`, so an old request never clears a newer one. */
let pendingToken: object | null = null;
/**
 * Bumped by accountChanged() and forgetAccount(). A request that started
 * before a bump may answer with data from before the change (or from before
 * sign-out), so its answer is dropped.
 */
let generation = 0;
let pendingGeneration = -1;

export const account = {
	get summary(): AccountSummary | null {
		return summary;
	},
	get status(): 'idle' | 'loading' | 'ready' | 'error' {
		return status;
	}
};

/**
 * Loads the account unless a fresh copy is already here. `force` always
 * fetches anew, also when a request is already on its way: that one may have
 * left before the change the caller wants to see.
 */
export function loadAccount(force = false): Promise<void> {
	if (pending) {
		// Started before accountChanged() or sign-out: its answer is dropped
		// and the data is not fresh, so a plain load afterwards fetches.
		if (pendingGeneration !== generation) return pending.then(() => loadAccount());
		if (force) return pending.then(() => loadAccount(true));
		return pending;
	}
	if (!force && summary && Date.now() - loadedAt < FRESH_MS) return Promise.resolve();
	if (!summary) status = 'loading';

	const mine = generation;
	const token = {};
	pendingToken = token;
	pendingGeneration = mine;
	let stale = false;
	const request = (async () => {
		try {
			const response = await fetch('/api/account');
			if (!response.ok) throw new Error(`account ${response.status}`);
			const data = (await response.json()) as AccountSummary;
			if (mine !== generation) {
				stale = true;
			} else {
				summary = data;
				loadedAt = Date.now();
				status = 'ready';
			}
		} catch {
			// Keep showing what we had; only an empty menu shows the error.
			if (mine === generation && !summary) status = 'error';
		} finally {
			if (pendingToken === token) {
				pending = null;
				pendingToken = null;
			}
		}
		// The account changed while this request was out and nothing is shown
		// yet: fetch it again rather than leave the menu loading. After
		// sign-out the status is 'idle' and nothing is fetched.
		if (stale && status === 'loading' && !pending) await loadAccount();
	})();
	// The request can finish before this line (fetch throwing at once); it
	// cleared its token then and must not be left behind as pending.
	if (pendingToken === token) pending = request;
	return request;
}

/** Saved teams or the roster changed: the next load fetches anew, even one already on its way. */
export function accountChanged(): void {
	generation += 1;
	loadedAt = 0;
}

/** Signed out: forget everything, including an answer still on its way. */
export function forgetAccount(): void {
	generation += 1;
	pending = null;
	pendingToken = null;
	summary = null;
	status = 'idle';
	loadedAt = 0;
}
