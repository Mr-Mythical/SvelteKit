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
	/** Specs the character is ranked in, best region rank first. */
	specs: (RankPlaces & { specName: string })[];
}

/** One entry of Raider.IO's `mythic_plus_ranks`, such as `overall` or `spec_102`. */
export interface RaiderIoRank {
	world?: number;
	region?: number;
	realm?: number;
}

function places(entry: RaiderIoRank | undefined): RankPlaces | null {
	const { world, region, realm } = entry ?? {};
	// Raider.IO reports 0 for a character without a rank.
	return world && region && realm ? { world, region, realm } : null;
}

/** Ranks from Raider.IO's `mythic_plus_ranks`; null when the character isn't ranked. */
export function ranksFromRaiderIo(
	raw: Record<string, RaiderIoRank> | null | undefined
): CharacterRanks | null {
	const overall = places(raw?.overall);
	if (!raw || !overall) return null;
	const specs: CharacterRanks['specs'] = [];
	for (const [field, entry] of Object.entries(raw)) {
		const id = /^spec_(\d+)$/.exec(field)?.[1];
		const spec = id ? specById(Number(id)) : null;
		const found = places(entry);
		if (spec && found) specs.push({ specName: spec.specName, ...found });
	}
	specs.sort((a, b) => a.region - b.region);
	return { overall, specs };
}

const place = (rank: number) => `#${rank.toLocaleString('en-US')}`;

/**
 * "#1,204 in EU · #56 Balance Druid in EU · #12 on Tarren Mill": the region
 * rank, the rank in the character's spec (or their best-ranked spec when the
 * current one has no rank), and the realm rank unless `realm` is false.
 */
export function rankLine(
	ranks: CharacterRanks,
	character: {
		region: string;
		realmName: string;
		className: string | null;
		specName: string | null;
	},
	opts: { realm?: boolean } = {}
): string {
	const region = character.region.toUpperCase();
	const spec = ranks.specs.find((s) => s.specName === character.specName) ?? ranks.specs[0];
	const parts = [`${place(ranks.overall.region)} in ${region}`];
	if (spec) {
		const specLabel = [spec.specName, character.className].filter(Boolean).join(' ');
		parts.push(`${place(spec.region)} ${specLabel} in ${region}`);
	}
	if (opts.realm !== false) parts.push(`${place(ranks.overall.realm)} on ${character.realmName}`);
	return parts.join(' · ');
}
