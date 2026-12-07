/**
 * A character's Mythic+ ranks this season, as Raider.IO reports them: where
 * the score places the character among every character Raider.IO tracks, in
 * the world, the region and on the realm, overall and per spec.
 */
import { specById } from '$lib/data/specIds';

export interface RankPlaces {
	world: number;
	region: number;
	realm: number;
}

export interface CharacterRanks {
	overall: RankPlaces;
	/**
	 * Rank in the spec most of the score was earned in, going by the spec each
	 * best run was timed as; null when the runs don't say or it has no rank.
	 */
	spec: (RankPlaces & { specName: string }) | null;
}

/** One entry of Raider.IO's `mythic_plus_ranks`, such as `overall` or `spec_102`. */
export interface RaiderIoRank {
	world?: number;
	region?: number;
	realm?: number;
}

/** The parts of a Raider.IO best run that say which spec timed it. */
export interface RaiderIoRunSpec {
	score?: number;
	spec?: { id?: number; name?: string };
}

function places(entry: RaiderIoRank | undefined): RankPlaces | null {
	const { world, region, realm } = entry ?? {};
	// Raider.IO reports 0 for a character without a rank.
	return world && region && realm ? { world, region, realm } : null;
}

/**
 * The spec most of the score was earned in: each best run's score, added up
 * per spec the key was timed as. Null when the runs don't name a spec.
 */
export function scoreSpec(runs: RaiderIoRunSpec[]): { id: number; name: string } | null {
	const totals = new Map<number, { name: string; score: number }>();
	for (const run of runs) {
		const id = run.spec?.id;
		const name = run.spec?.name || (id ? specById(id)?.specName : undefined);
		if (!id || !name || !run.score) continue;
		const total = totals.get(id) ?? { name, score: 0 };
		total.score += run.score;
		totals.set(id, total);
	}
	let best: { id: number; name: string; score: number } | null = null;
	for (const [id, total] of totals) {
		if (!best || total.score > best.score) best = { id, ...total };
	}
	return best && { id: best.id, name: best.name };
}

/**
 * Ranks from Raider.IO's `mythic_plus_ranks`, with the spec rank for the spec
 * the best runs were mostly timed as; null when the character isn't ranked.
 */
export function ranksFromRaiderIo(
	raw: Record<string, RaiderIoRank> | null | undefined,
	bestRuns: RaiderIoRunSpec[] = []
): CharacterRanks | null {
	const overall = places(raw?.overall);
	if (!raw || !overall) return null;
	const main = scoreSpec(bestRuns);
	const specPlaces = main ? places(raw[`spec_${main.id}`]) : null;
	return {
		overall,
		spec: main && specPlaces ? { specName: main.name, ...specPlaces } : null
	};
}

const place = (rank: number) => `#${rank.toLocaleString('en-US')}`;

/**
 * "#1,204 in EU · #56 Balance Druid in EU · #12 on Tarren Mill": the region
 * rank, the rank in the spec the score was mostly earned in, and the realm
 * rank unless `realm` is false.
 */
export function rankLine(
	ranks: CharacterRanks,
	character: { region: string; realmName: string; className: string | null },
	opts: { realm?: boolean } = {}
): string {
	const region = character.region.toUpperCase();
	const parts = [`${place(ranks.overall.region)} in ${region}`];
	// Copies stored by an earlier version have no `spec`.
	if (ranks.spec) {
		const specLabel = [ranks.spec.specName, character.className].filter(Boolean).join(' ');
		parts.push(`${place(ranks.spec.region)} ${specLabel} in ${region}`);
	}
	if (opts.realm !== false) parts.push(`${place(ranks.overall.realm)} on ${character.realmName}`);
	return parts.join(' · ');
}
