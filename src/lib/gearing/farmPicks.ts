/**
 * Top farm picks for a Battle.net character: the same single-swap scoring as
 * the Farm priority dashboard (Hero track, default rank), reduced to the best
 * few bosses. Runs in the browser after the gearing game data loads.
 */
import { characterScoring, unmodelledSpecReason } from './characterPlans';
import type { ArmoryCharacterResponse } from './armory';
import type { LoadedGameData } from './loadGameData';
import {
	listSeasonTracks,
	rankSeasonInstancesFromEstimates,
	rankSeasonSlotGroups,
	resolveSeasonCandidates,
	type SeasonTrackName
} from './season';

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
	const scoring = characterScoring(data, character);
	if (!scoring) return { kind: 'unavailable', reason: unmodelledSpecReason(character) };
	const { spec, state } = scoring;

	const tracks = listSeasonTracks(seasonLoot);
	const track = tracks.includes(DEFAULT_TRACK) ? DEFAULT_TRACK : tracks[0];
	if (!track) return { kind: 'unavailable', reason: 'No loot tracks in the season data.' };

	const trackRank = seasonLoot.tracks[track]?.defaultRank ?? FALLBACK_RANK;
	const candidates = resolveSeasonCandidates(itemDb, seasonLoot, track, trackRank, spec);
	const groups = rankSeasonSlotGroups(model, state, candidates.pieces, { itemDb });
	const picks = rankSeasonInstancesFromEstimates(groups)
		.filter((boss) => boss.priority !== null && boss.bestDps > 0)
		.slice(0, limit)
		.map((boss) => {
			const top = boss.upgrades[0];
			return {
				encounterName: boss.encounterName,
				instanceName: boss.instanceName,
				instanceKind: boss.instanceKind,
				bestDps: boss.bestDps,
				item: top
					? { name: top.piece.name || `Item ${top.piece.itemId}`, slotLabel: top.slotLabel }
					: null
			};
		});
	return { kind: 'ok', picks, track };
}
