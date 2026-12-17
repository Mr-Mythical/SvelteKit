/**
 * Copy and small decisions for the /gearing page, kept out of the component
 * so they can be tested on their own.
 */

import { SEASON_LOOT_SEASON } from './versions';

/**
 * The season's display name from its slug in the season loot file:
 * "midnight-s2" → "Midnight Season 2". Null when the slug has another shape,
 * so the caller can fall back to another name (see seasonLootName).
 */
export function seasonDisplayName(slug: string | null | undefined): string | null {
	const match = /^([a-z]+(?:-[a-z]+)*)-s(\d{1,2})$/.exec((slug ?? '').trim().toLowerCase());
	if (!match) return null;
	const expansion = match[1]
		.split('-')
		.map((word, i) =>
			// "the-war-within" → "The War Within"; small words stay lowercase inside a name.
			i > 0 && SMALL_WORDS.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)
		)
		.join(' ');
	return `${expansion} Season ${Number(match[2])}`;
}

const SMALL_WORDS = new Set(['of', 'the', 'and']);

/**
 * The season's name for the page copy, as in "rank Midnight Season 2 loot".
 * Before the loot file loads (and in the server HTML) it is the season the
 * published file covers. The last fallback is possessive, so the sentences it
 * goes into still read: "rank this season's dungeon and raid loot".
 */
export function seasonLootName(slug: string | null | undefined): string {
	return seasonDisplayName(slug) ?? seasonDisplayName(SEASON_LOOT_SEASON) ?? "this season's";
}

/**
 * The page's address for a loaded character, so a reload or a shared link
 * brings back the same one. Other query parameters are kept.
 */
export function gearingCharacterUrl(
	current: URL,
	character: { region: string; realm: string; name: string }
): URL {
	const url = new URL(current);
	url.searchParams.set('region', character.region.trim().toLowerCase());
	url.searchParams.set('realm', character.realm.trim());
	url.searchParams.set('name', character.name.trim());
	return url;
}

export type FarmEmptyState = {
	/** Scoring failed; the error is shown on its own. */
	scoreError: boolean;
	/** Scoring is still running. */
	scoring: boolean;
	/** At least one equipped piece has a slot, so it can be compared against. */
	gearReadable: boolean;
	/** Season items shown under the current instance filter. */
	itemCount: number;
	/** How many of those are selected. */
	selectedCount: number;
	/** Deselected items that would have been an upgrade. */
	deselectedUpgrades: number;
	/** Any item has a ΔDPS estimate. */
	hasEstimates: boolean;
};

/**
 * What the Farm tab says when no boss is worth farming, or null when it
 * should say nothing (the error is already shown).
 */
export function farmEmptyMessage(state: FarmEmptyState): string | null {
	if (state.scoreError) return null;
	if (state.scoring) return 'Scoring bosses…';
	if (!state.gearReadable) {
		return "We could not read this character's equipped gear from Battle.net, so there is nothing to compare loot against.";
	}
	if (state.itemCount > 0 && state.selectedCount === 0) {
		return 'Every item is deselected. Select items in Season BiS to rank bosses.';
	}
	if (state.deselectedUpgrades > 0) {
		const noun = state.deselectedUpgrades === 1 ? 'upgrade is' : 'upgrades are';
		return `No upgrades among the selected items. ${state.deselectedUpgrades} ${noun} deselected in Season BiS.`;
	}
	if (state.hasEstimates) {
		return 'No positive upgrades vs your equipped gear at this track. Nothing to farm.';
	}
	return 'No usable loot matches this filter.';
}

/**
 * What a finished search with no upgrade rows says. Only a full search can
 * say the gear is already the best; a stopped or capped one only checked part.
 */
export function searchNoUpgradeMessage(result: {
	combinationsChecked: number;
	stopped?: boolean;
	combinationsCapped?: boolean;
}): string | null {
	if (result.combinationsChecked <= 0) return null;
	if (result.stopped || result.combinationsCapped) {
		return 'No upgrade found in the combinations checked. Run the full search to be sure.';
	}
	return 'Already optimal vs the season catalogue at this track.';
}

/**
 * One farm re-rank's outcome. The error belongs to this pass alone: a later
 * pass that works clears it, so one failed toggle does not leave the alert up
 * for every toggle after it.
 */
export function farmRankOutcome<G>(
	rank: () => G[],
	errorText: string
): { groups: G[]; error: string | null; failure?: unknown } {
	try {
		return { groups: rank(), error: null };
	} catch (failure) {
		return { groups: [], error: errorText, failure };
	}
}
