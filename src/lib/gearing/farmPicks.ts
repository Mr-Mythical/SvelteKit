/**
 * Top farm picks for a Battle.net character: the same single-swap scoring as
 * the Farm priority dashboard (Hero track, default rank), reduced to the best
 * few bosses. Runs in the browser after the gearing game data loads.
 */
import {
	armoryToEquippedPieces,
	resolveArmoryEquipment,
	type ArmoryCharacterResponse
} from './armory';
import { hasCombatStats, sumEquippedCombatStats } from './gearStats';
import type { LoadedGameData } from './loadGameData';
import {
	listSeasonTracks,
	rankSeasonInstancesFromEstimates,
	rankSeasonSlotGroups,
	resolveSeasonCandidates,
	type SeasonTrackName
} from './season';
import { emptyCharacterState, type CharacterState } from './types';
import { annotatePiecesFromItemDb } from './usable';

/** Same defaults as the Farm priority page. */
const DEFAULT_TRACK: SeasonTrackName = 'Hero';
const FALLBACK_RANK = 6;

export interface FarmPick {
	encounterName: string;
	instanceName: string;
	instanceKind: string;
	/** Biggest single upgrade from this boss, in DPS. */
	bestDps: number;
	/** The item behind `bestDps`. */
	item: { name: string; slotLabel: string } | null;
}

export type FarmPicksResult =
	| { kind: 'ok'; picks: FarmPick[]; track: SeasonTrackName }
	| { kind: 'unavailable'; reason: string };

export function computeFarmPicks(
	data: LoadedGameData,
	character: ArmoryCharacterResponse,
	limit = 3
): FarmPicksResult {
	const { model, itemDb, seasonLoot } = data;
	if (!seasonLoot) {
		return { kind: 'unavailable', reason: 'The season loot list failed to load.' };
	}
	const loaded = resolveArmoryEquipment(itemDb, character, model.specKeys);
	const spec = loaded.matchedSpecKey;
	if (!spec) {
		return {
			kind: 'unavailable',
			reason: 'Farm picks cover damage specs. Tank and healer specs are not modelled yet.'
		};
	}

	const equipped = annotatePiecesFromItemDb(
		armoryToEquippedPieces(character, loaded.resolved),
		itemDb
	);
	const stats = hasCombatStats(loaded.stats) ? loaded.stats : sumEquippedCombatStats(equipped);
	const state: CharacterState = { ...emptyCharacterState(spec), equipped, stats: { ...stats } };

	const tracks = listSeasonTracks(seasonLoot);
	const track = tracks.includes(DEFAULT_TRACK) ? DEFAULT_TRACK : tracks[0];
	if (!track) return { kind: 'unavailable', reason: 'No loot tracks in the season data.' };

	const rank = seasonLoot.tracks[track]?.defaultRank ?? FALLBACK_RANK;
	const candidates = resolveSeasonCandidates(itemDb, seasonLoot, track, rank, spec);
	const groups = rankSeasonSlotGroups(model, state, candidates.pieces, { itemDb });
	const picks = rankSeasonInstancesFromEstimates(groups)
		.filter((rank) => rank.priority !== null && rank.bestDps > 0)
		.slice(0, limit)
		.map((rank) => {
			const top = rank.upgrades[0];
			return {
				encounterName: rank.encounterName,
				instanceName: rank.instanceName,
				instanceKind: rank.instanceKind,
				bestDps: rank.bestDps,
				item: top
					? { name: top.piece.name || `Item ${top.piece.itemId}`, slotLabel: top.slotLabel }
					: null
			};
		});
	return { kind: 'ok', picks, track };
}
