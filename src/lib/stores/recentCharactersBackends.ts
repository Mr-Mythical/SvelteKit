/**
 * Recent characters: the two persistence backends, built on the shared
 * helpers in `recentStore.ts` (which also holds the fallback policy).
 */
import { RECENT_CHARACTERS_MAX } from '$lib/recentLimits';
import { apiRecentBackend, localStorageRecentBackend, type RecentBackend } from './recentStore';

export interface RecentCharacter {
	region: string;
	realm: string;
	characterName: string;
	className?: string | null;
}

export type RecentCharactersBackend = RecentBackend<RecentCharacter>;

function normalizeIdentityPart(value: string): string {
	return value.trim().toLowerCase();
}

/** One entry per character, whatever the case of the name or realm. */
export function characterIdentity(character: RecentCharacter): string {
	return `${normalizeIdentityPart(character.region)}::${normalizeIdentityPart(character.realm)}::${normalizeIdentityPart(character.characterName)}`;
}

export const apiRecentCharactersBackend: RecentCharactersBackend =
	apiRecentBackend<RecentCharacter>('/api/recent-characters', 'recentCharacters/api');

export const localStorageRecentCharactersBackend: RecentCharactersBackend =
	localStorageRecentBackend<RecentCharacter>({
		key: 'recentCharacters',
		max: RECENT_CHARACTERS_MAX,
		identity: characterIdentity,
		scope: 'recentCharacters/localStorage'
	});
