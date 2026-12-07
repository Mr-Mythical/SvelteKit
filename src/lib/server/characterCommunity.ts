/**
 * "Played with" for a character page, from collected leaderboard data. An
 * extra: a failure leaves it out instead of failing the page.
 */
import { noteKnownCharacter, playedWith, type PlayedWith } from '$lib/db/playerCollection';
import type { CharacterKey } from '$lib/db/characterSnapshots';
import type { CharacterProfile } from './characterProfile';
import { logServerWarn } from './logger';

export interface CharacterCommunity {
	playedWith: PlayedWith[];
}

export async function loadCharacterCommunity(
	key: CharacterKey,
	profile: CharacterProfile
): Promise<CharacterCommunity> {
	const { armory, score, hasMythicPlus } = profile.data;

	// A fresh profile is the newest score we have: keep the collected copy current.
	if (!profile.stale) {
		try {
			await noteKnownCharacter(key, {
				displayName: armory.name,
				className: armory.characterClass ?? null,
				specName: armory.characterClass && armory.activeSpec ? armory.activeSpec : null,
				score: hasMythicPlus ? score : 0
			});
		} catch (error) {
			logServerWarn('characterCommunity', 'could not record character', error);
		}
	}

	const mates = await playedWith(key).catch((error) => {
		logServerWarn('characterCommunity', 'played-with failed', error);
		return [];
	});
	return { playedWith: mates };
}
