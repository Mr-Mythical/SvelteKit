/**
 * "Played with" for a character page, from collected leaderboard data. An
 * extra: a failure leaves it out instead of failing the page.
 */
import { playedWith, type PlayedWith } from '$lib/db/playerCollection';
import type { CharacterKey } from '$lib/db/characterSnapshots';
import { logServerWarn } from './logger';

export interface CharacterCommunity {
	playedWith: PlayedWith[];
}

export async function loadCharacterCommunity(key: CharacterKey): Promise<CharacterCommunity> {
	const mates = await playedWith(key).catch((error) => {
		logServerWarn('characterCommunity', 'played-with failed', error);
		return [];
	});
	return { playedWith: mates };
}
