/**
 * Ranks and "played with" for a character page, from collected leaderboard
 * data. Both are extras: a failure leaves them out instead of failing the page.
 */
import {
	characterRanks,
	noteKnownCharacter,
	playedWith,
	type CharacterRanks,
	type PlayedWith
} from '$lib/db/playerCollection';
import type { CharacterKey } from '$lib/db/characterSnapshots';
import type { CharacterProfile } from './characterProfile';
import { logServerWarn } from './logger';

export interface CharacterCommunity {
	ranks: CharacterRanks | null;
	playedWith: PlayedWith[];
}

/** Ranks need this many other scored characters on the realm to mean something. */
export const MIN_RANKED = 10;

export async function loadCharacterCommunity(
	key: CharacterKey,
	profile: CharacterProfile
): Promise<CharacterCommunity> {
	const { armory, score, hasMythicPlus } = profile.data;
	const spec =
		armory.characterClass && armory.activeSpec
			? { className: armory.characterClass, specName: armory.activeSpec }
			: null;

	// A fresh profile is the newest score we have: keep the collected copy current.
	if (!profile.stale) {
		try {
			await noteKnownCharacter(key, {
				displayName: armory.name,
				className: spec?.className ?? null,
				specName: spec?.specName ?? null,
				score: hasMythicPlus ? score : 0
			});
		} catch (error) {
			logServerWarn('characterCommunity', 'could not record character', error);
		}
	}

	const [ranks, mates] = await Promise.all([
		hasMythicPlus && score > 0
			? characterRanks(key, score, spec).catch((error) => {
					logServerWarn('characterCommunity', 'ranks failed', error);
					return null;
				})
			: Promise.resolve(null),
		playedWith(key).catch((error) => {
			logServerWarn('characterCommunity', 'played-with failed', error);
			return [];
		})
	]);

	return {
		ranks: ranks && ranks.realm.of > MIN_RANKED ? ranks : null,
		playedWith: mates
	};
}
