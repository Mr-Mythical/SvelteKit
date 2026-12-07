/**
 * The signed-in account's characters, teams and guilds for the profile menu,
 * loaded the first time a menu opens and shared by every menu on the page.
 * Browser only: nothing is loaded during server rendering.
 */
import type { AccountSummary } from './types';

/** Reload when a menu opens and the data is older than this. */
const FRESH_MS = 60_000;

let summary = $state<AccountSummary | null>(null);
let status = $state<'idle' | 'loading' | 'ready' | 'error'>('idle');
let loadedAt = 0;
let pending: Promise<void> | null = null;

export const account = {
	get summary(): AccountSummary | null {
		return summary;
	},
	get status(): 'idle' | 'loading' | 'ready' | 'error' {
		return status;
	}
};

/** Loads the account unless a fresh copy is already here. */
export function loadAccount(force = false): Promise<void> {
	if (pending) return pending;
	if (!force && summary && Date.now() - loadedAt < FRESH_MS) return Promise.resolve();
	if (!summary) status = 'loading';
	pending = (async () => {
		try {
			const response = await fetch('/api/account');
			if (!response.ok) throw new Error(`account ${response.status}`);
			summary = (await response.json()) as AccountSummary;
			loadedAt = Date.now();
			status = 'ready';
		} catch {
			// Keep showing what we had; only an empty menu shows the error.
			if (!summary) status = 'error';
		} finally {
			pending = null;
		}
	})();
	return pending;
}

/** Saved teams or the roster changed: the next menu open reloads. */
export function accountChanged(): void {
	loadedAt = 0;
}

/** Signed out: forget everything. */
export function forgetAccount(): void {
	summary = null;
	status = 'idle';
	loadedAt = 0;
}
