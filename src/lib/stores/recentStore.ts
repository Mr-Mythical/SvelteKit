/**
 * Shared machinery for the "recent" lists (recent characters, recent
 * reports): an API backend, a localStorage backend and the store that picks
 * between them.
 *
 * The policy, in one place for both lists:
 * - The API is the source of truth for a signed-in player.
 * - localStorage is only a fallback while the API is unavailable (a network
 *   error, a 5xx or a 429). A 401 means "not signed in": the list is empty
 *   and any local copy is removed, so a signed-out visitor on a shared
 *   computer never sees what the last player looked up. Any other 4xx means
 *   the API refused this request (a level-70 alt, a title that is too long,
 *   a refused load): nothing is written locally and the list on screen stays
 *   as it is.
 * - When the API answers a signed-in load, the local copy is removed too: it
 *   was only kept for the outage. An add during a later outage builds on the
 *   list on screen, so a brief outage never shrinks it to the one new item.
 * - Only the newest load or add may change the list, so a slow answer never
 *   replaces a newer one.
 *
 * `source` says which backend the list on screen came from, so a page can
 * say the list is an offline copy.
 */
import { get, writable } from 'svelte/store';
import { browser } from '$app/environment';
import { logClientError } from '$lib/clientLog';

export type RecentSource = 'api' | 'local-storage' | null;

/**
 * How a backend answered: the list, or why there is none. A refusal carries
 * the server's `{error}` text when it gave one ("Only endgame characters can
 * be saved"), so a page can say why.
 */
export type RecentOutcome<T> =
	| { status: 'ok'; items: T[] }
	| { status: 'unauthorized' }
	| { status: 'rejected'; message?: string }
	| { status: 'unavailable' };

/**
 * What an add did: `ok` (saved by the API), `unavailable` (the API was down;
 * kept locally when the browser allows it), `unauthorized` (signed out) or
 * `rejected` (refused by the server, with its reason when it gave one).
 */
export type RecentAddResult =
	| { status: 'ok' }
	| { status: 'unauthorized' }
	| { status: 'rejected'; message?: string }
	| { status: 'unavailable' };

export interface RecentBackend<T> {
	readonly name: 'api' | 'local-storage';
	load(): Promise<RecentOutcome<T>>;
	/**
	 * `items` is the list after the add when the backend knows it. `base` is
	 * the list on screen; the localStorage backend builds on it when it holds
	 * no copy of its own.
	 */
	add(
		item: T,
		base?: T[]
	): Promise<{ status: 'ok'; items?: T[] } | Exclude<RecentOutcome<T>, { status: 'ok' }>>;
	/** Forget everything this backend holds for the visitor; a no-op for the API. */
	clear(): void;
}

type Failure =
	| { status: 'unauthorized' }
	| { status: 'rejected'; message?: string }
	| { status: 'unavailable' };

/** The longest refusal text passed on to a page. */
const MAX_REFUSAL_MESSAGE = 200;

/** The `{error}` text of a refusal, or undefined when the body has none. */
async function refusalMessage(response: Response): Promise<string | undefined> {
	try {
		const body: unknown = await response.json();
		const error = (body as { error?: unknown } | null)?.error;
		return typeof error === 'string' && error.trim()
			? error.trim().slice(0, MAX_REFUSAL_MESSAGE)
			: undefined;
	} catch {
		return undefined;
	}
}

/** What an API status means for the fallback: only an outage falls back to localStorage. */
export function classifyStatus(status: number): Failure {
	if (status === 401) return { status: 'unauthorized' };
	if (status >= 500 || status === 429) return { status: 'unavailable' };
	return { status: 'rejected' };
}

/** The API half: GET and POST on `path`. */
export function apiRecentBackend<T>(path: string, scope: string): RecentBackend<T> {
	return {
		name: 'api',
		async load() {
			try {
				const response = await fetch(path);
				if (!response.ok) return classifyStatus(response.status);
				const items: unknown = await response.json();
				return Array.isArray(items)
					? { status: 'ok', items: items as T[] }
					: { status: 'unavailable' };
			} catch (error) {
				logClientError(scope, 'load failed', error);
				return { status: 'unavailable' };
			}
		},
		async add(item) {
			try {
				const response = await fetch(path, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify(item)
				});
				if (response.ok) return { status: 'ok' };
				const outcome = classifyStatus(response.status);
				if (outcome.status === 'unavailable') {
					logClientError(
						scope,
						`add failed status=${response.status}`,
						new Error(`status ${response.status}`)
					);
				} else if (outcome.status === 'rejected') {
					// The server refused this item on purpose; not an error in the app.
					console.warn(`[${scope}] add refused status=${response.status}`);
					const message = await refusalMessage(response);
					return message ? { status: 'rejected', message } : outcome;
				}
				return outcome;
			} catch (error) {
				logClientError(scope, 'add failed', error);
				return { status: 'unavailable' };
			}
		},
		clear() {}
	};
}

/**
 * localStorage, or null when there is none or the browser blocks it. With
 * site data blocked, merely reading `window.localStorage` throws.
 */
function storage(): Storage | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage;
	} catch {
		return null;
	}
}

/** The localStorage half: at most `max` items under `key`, newest first, one per identity. */
export function localStorageRecentBackend<T>(options: {
	key: string;
	max: number;
	identity: (item: T) => string;
	scope: string;
}): RecentBackend<T> {
	const { key, max, identity, scope } = options;

	function dedupe(items: T[]): T[] {
		const seen = new Set<string>();
		return items.filter((item) => {
			const id = identity(item);
			if (seen.has(id)) return false;
			seen.add(id);
			return true;
		});
	}

	function read(store: Storage): T[] {
		try {
			const stored = store.getItem(key);
			if (!stored) return [];
			const parsed: unknown = JSON.parse(stored);
			return Array.isArray(parsed) ? dedupe(parsed as T[]) : [];
		} catch (error) {
			logClientError(scope, 'read failed', error);
			return [];
		}
	}

	return {
		name: 'local-storage',
		async load() {
			const store = storage();
			return store ? { status: 'ok', items: read(store) } : { status: 'unavailable' };
		},
		async add(item, base) {
			const store = storage();
			if (!store) return { status: 'unavailable' };
			try {
				const id = identity(item);
				// The copy is removed whenever the API answers, so during an outage
				// that follows an API load the list on screen is the newer one.
				const own = read(store);
				const current = own.length > 0 ? own : dedupe(base ?? []);
				const next = [item, ...current.filter((other) => identity(other) !== id)].slice(0, max);
				store.setItem(key, JSON.stringify(next));
				return { status: 'ok', items: next };
			} catch (error) {
				logClientError(scope, 'save failed', error);
				return { status: 'unavailable' };
			}
		},
		clear() {
			try {
				storage()?.removeItem(key);
			} catch {
				// Nothing stored that could be read either.
			}
		}
	};
}

/** The store over an API backend with a localStorage fallback. See the policy above. */
export function createRecentStore<T>(api: RecentBackend<T>, local: RecentBackend<T>) {
	const { subscribe, set } = writable<T[]>([]);
	const { subscribe: subscribeLoading, set: setLoading } = writable<boolean>(false);
	const { subscribe: subscribeSource, set: setSource } = writable<RecentSource>(null);

	/** Bumped by every load, local add and clear; only the latest may change the list. */
	let seq = 0;
	/** Loads and adds still running: `loading` stays true until all have finished. */
	let inFlight = 0;

	function show(token: number, items: T[], source: RecentSource) {
		if (token !== seq) return;
		set(items);
		setSource(source);
	}

	async function tracked<R>(work: () => Promise<R>): Promise<R> {
		inFlight += 1;
		setLoading(true);
		try {
			return await work();
		} finally {
			inFlight -= 1;
			setLoading(inFlight > 0);
		}
	}

	/** Loads the list; returns where it came from (null: no new list, e.g. signed out or refused). */
	async function load(): Promise<RecentSource> {
		const token = ++seq;
		const fromApi = await api.load();
		if (fromApi.status === 'ok') {
			local.clear();
			show(token, fromApi.items, 'api');
			return 'api';
		}
		if (fromApi.status === 'unauthorized') {
			local.clear();
			show(token, [], null);
			return null;
		}
		if (fromApi.status === 'rejected') {
			// The API refused this load on purpose: keep whatever is on screen.
			return null;
		}
		const fromLocal = await local.load();
		if (fromLocal.status === 'ok') {
			show(token, fromLocal.items, 'local-storage');
			return 'local-storage';
		}
		return null;
	}

	/** Loads the list. Resolves to its source, or null when no new list was loaded. */
	async function init(): Promise<RecentSource> {
		if (!browser) return null;
		return tracked(load);
	}

	/** Adds an item. Resolves to what happened, with the server's reason for a refusal. */
	async function add(item: T): Promise<RecentAddResult> {
		if (!browser) return { status: 'unavailable' };
		return tracked(async (): Promise<RecentAddResult> => {
			const result = await api.add(item);
			if (result.status === 'ok') {
				await load();
				return { status: 'ok' };
			}
			// Signed out, or refused by the server: nothing to keep.
			if (result.status === 'unauthorized') return { status: 'unauthorized' };
			if (result.status === 'rejected') {
				return result.message
					? { status: 'rejected', message: result.message }
					: { status: 'rejected' };
			}

			// API unavailable: keep it locally so the player still has it next time.
			const token = ++seq;
			const saved = await local.add(item, get({ subscribe }));
			if (saved.status === 'ok' && saved.items) show(token, saved.items, 'local-storage');
			return { status: 'unavailable' };
		});
	}

	/** Empties the list and removes the local copy, e.g. on sign-out. */
	function clear() {
		seq += 1;
		local.clear();
		set([]);
		setSource(null);
	}

	return {
		subscribe,
		loading: { subscribe: subscribeLoading },
		source: { subscribe: subscribeSource },
		init,
		add,
		clear
	};
}
