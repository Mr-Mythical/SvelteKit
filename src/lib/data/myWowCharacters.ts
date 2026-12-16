import { writable } from 'svelte/store';
import { browser } from '$app/environment';
import type { Region } from '$lib/types/realms';

export interface MyWowCharacter {
	characterName: string;
	realm: string;
	realmName: string;
	region: Region;
	level: number;
	className: string | null;
	raceName: string | null;
	faction: 'ALLIANCE' | 'HORDE' | null;
	score?: number | null;
}

export type MyWowCharactersState = {
	characters: MyWowCharacter[];
	hasScope: boolean;
	hasAccount: boolean;
	/**
	 * The player has to sign in to Battle.net again before the roster can
	 * refresh: the sign-in has expired, or it lacks the WoW profile scope.
	 */
	needsReauth: boolean;
	/** A refresh did not reach Battle.net: the characters are the saved roster. */
	stale: boolean;
	loaded: boolean;
	/**
	 * The last load failed (a server error or no connection). The other
	 * fields then still hold the last good answer, so check this before
	 * reading `hasAccount` as "no account linked".
	 */
	error: boolean;
};

const initialState: MyWowCharactersState = {
	characters: [],
	hasScope: false,
	hasAccount: false,
	needsReauth: false,
	stale: false,
	loaded: false,
	error: false
};

/** Thrown by `refresh()` when Battle.net could not be reached; the message suits a toast. */
export class RosterRefreshError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'RosterRefreshError';
	}
}

type LoadResult = { ok: boolean; stale: boolean; needsReauth: boolean; hasScope: boolean };

function createMyWowCharacters() {
	const { subscribe, set, update } = writable<MyWowCharactersState>(initialState);
	const loading = writable<boolean>(false);
	let initPromise: Promise<void> | undefined;

	async function load(options: { refresh?: boolean } = {}): Promise<LoadResult> {
		const failed: LoadResult = { ok: false, stale: false, needsReauth: false, hasScope: false };
		if (!browser) return failed;
		loading.set(true);
		try {
			const query = options.refresh ? '?refresh=1' : '';
			const response = await fetch(`/api/my-wow-characters${query}`);
			if (!response.ok) {
				update((s) => ({ ...s, loaded: true, error: true }));
				return failed;
			}
			const data = (await response.json()) as {
				characters: MyWowCharacter[];
				hasScope: boolean;
				hasAccount: boolean;
				needsReauth?: boolean;
				stale: boolean;
			};
			const needsReauth = data.needsReauth ?? false;
			set({ ...data, needsReauth, loaded: true, error: false });
			return { ok: true, stale: data.stale, needsReauth, hasScope: data.hasScope };
		} catch (error) {
			console.error('myWowCharacters: load failed', error);
			update((s) => ({ ...s, loaded: true, error: true }));
			return failed;
		} finally {
			loading.set(false);
		}
	}

	return {
		subscribe,
		loading: { subscribe: loading.subscribe },
		// Several components call init() on mount; share one request between
		// them. A failed load is not kept, so the next init() tries again.
		init: () =>
			(initPromise ??= load().then((result) => {
				if (!result.ok) initPromise = undefined;
			})),
		/**
		 * Fetch the roster from Battle.net again. Resolves when it was
		 * refreshed; rejects with a RosterRefreshError when it was not, after
		 * the store has been updated with whatever the server answered.
		 */
		refresh: async (): Promise<void> => {
			const result = await load({ refresh: true });
			if (!result.ok) {
				throw new RosterRefreshError('Could not load your characters. Try again.');
			}
			if (result.needsReauth) {
				// hasScope is false only when the sign-in lacks the WoW profile
				// scope and there are no characters to list. With characters,
				// the cause can be either, so the message fits both.
				throw new RosterRefreshError(
					result.hasScope
						? 'Sign in to Battle.net again to refresh your characters.'
						: 'Sign in to Battle.net again and allow access to your WoW profile to load your characters.'
				);
			}
			if (result.stale) {
				throw new RosterRefreshError('Battle.net did not answer. Showing your saved roster.');
			}
		}
		// No reset(): signing out (Auth.js signOut) loads a new page, which
		// starts this store over.
	};
}

export const myWowCharacters = createMyWowCharacters();
