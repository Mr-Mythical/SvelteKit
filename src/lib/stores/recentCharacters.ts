/**
 * The recent-characters list: the API for a signed-in player, with the
 * browser's localStorage only as a fallback while the API is down. The
 * policy (401, other refusals, outages, which answer wins) lives in
 * `recentStore.ts`, shared with the recent-reports list.
 *
 * `source` says which backend the list on screen came from ('local-storage'
 * means an offline copy). `clear()` empties the list and removes the local
 * copy; call it on sign-out.
 */
import {
	apiRecentCharactersBackend,
	localStorageRecentCharactersBackend,
	type RecentCharacter
} from './recentCharactersBackends';
import { createRecentStore, type RecentSource } from './recentStore';

export type { RecentCharacter };

export type RecentCharactersSource = RecentSource;

export const recentCharacters = createRecentStore<RecentCharacter>(
	apiRecentCharactersBackend,
	localStorageRecentCharactersBackend
);
