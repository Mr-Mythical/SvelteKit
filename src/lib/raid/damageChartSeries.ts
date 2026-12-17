/**
 * Pure data shaping for the raid log damage chart, kept out of the component
 * so it can be tested without a canvas.
 */
import type { Player, Series } from '$lib/types/apiTypes';
import { classSpecAbilities } from '$lib/types/classData';
import { classColors } from '$lib/ui/classColors';
import { RaidDifficulty, type ChartDifficulty } from '$lib/raidDifficulty';
import type { BossAbilityGroup } from '$lib/ui/abilityMetadata';

/**
 * Healer cooldown ids to names, built once. The chart looks a name up for
 * every cast on every redraw and tooltip, so a nested scan of every class
 * and spec each time added up on long pulls.
 */
export const specAbilityNames: ReadonlyMap<number, string> = (() => {
	const names = new Map<number, string>();
	for (const specs of Object.values(classSpecAbilities)) {
		for (const spec of Object.values(specs)) {
			for (const ability of [...spec.Major, ...spec.Minor]) {
				if (!names.has(ability.id)) names.set(ability.id, ability.name);
			}
		}
	}
	return names;
})();

export function getSpecAbilityName(abilityGameID: number): string | null {
	return specAbilityNames.get(abilityGameID) ?? null;
}

/**
 * The series whose start and step set the x axis: the damage series, or the
 * first healing series when a pull came back without damage data.
 */
export function pickTimelineSeries(
	damageEvents: readonly Series[],
	healingEvents: readonly Series[]
): Series | undefined {
	return [damageEvents[0], healingEvents[0]].find((series) => Array.isArray(series?.data));
}

/** Seconds since the pull started for each point, and the point values. */
export function extractSeriesTimeline(series: Series | undefined): {
	timestamps: number[];
	values: number[];
} {
	if (!series || !Array.isArray(series.data)) return { timestamps: [], values: [] };
	const interval = series.pointInterval || 1000;
	return {
		timestamps: series.data.map((_, i) => (i * interval) / 1000),
		values: series.data
	};
}

export interface HealerSeries {
	label: string;
	/** The healer's actor id in the report, which cast events use as sourceID. */
	sourceId: number | undefined;
	color: string;
	values: number[];
}

export interface ChartSeries {
	labels: string[];
	damageTakenData: number[];
	averageDamageByDifficulty: Record<ChartDifficulty, number[]>;
	effectiveHealingData: number[];
	healingSeries: HealerSeries[];
}

export function buildChartSeries(input: {
	damageEvents: readonly Series[];
	healingEvents: readonly Series[];
	allHealers: readonly Player[];
	/** World average damage taken by whole second, per difficulty. */
	averageBySecond: Record<ChartDifficulty, ReadonlyMap<number, number>>;
}): ChartSeries {
	const { damageEvents, healingEvents, allHealers, averageBySecond } = input;
	const timeline = extractSeriesTimeline(pickTimelineSeries(damageEvents, healingEvents));
	const damageTakenData =
		damageEvents[0] && Array.isArray(damageEvents[0].data) ? damageEvents[0].data : [];

	// Only actual healers get their own line, matched by GUID.
	const healersByGuid = new Map(allHealers.map((healer) => [healer.guid, healer]));
	const healingSeries: HealerSeries[] = healingEvents
		.filter((series) => typeof series.guid === 'number' && healersByGuid.has(series.guid))
		.map((series) => {
			const healer = healersByGuid.get(series.guid as number);
			return {
				label: healer?.name ?? series.name,
				sourceId: healer?.id,
				color: (healer && classColors[healer.type]) || '#ffffff',
				values: series.data
			};
		});

	// Effective healing is the "Total" series, or the sum of every series.
	const totalSeries = healingEvents.find((series) => series.name === 'Total');
	const effectiveHealingData = totalSeries
		? totalSeries.data
		: healingEvents.length > 0
			? healingEvents[0].data.map((_, index) =>
					healingEvents.reduce((sum, series) => sum + (series.data[index] || 0), 0)
				)
			: [];

	return {
		labels: timeline.timestamps.map((ts) => ts.toFixed(1)),
		damageTakenData,
		averageDamageByDifficulty: Object.fromEntries(
			RaidDifficulty.covered.map((diff) => [
				diff,
				timeline.timestamps.map((ts) => averageBySecond[diff].get(Math.round(ts)) ?? Number.NaN)
			])
		) as Record<ChartDifficulty, number[]>,
		effectiveHealingData,
		healingSeries
	};
}

/**
 * The healer ids whose cooldown markers are hidden after a legend click.
 * Returns the same set when nothing changes, so a click on a non-healer
 * line does not rebuild the annotations.
 */
export function toggleHiddenHealer(
	hidden: ReadonlySet<number>,
	sourceId: number | undefined,
	hide: boolean
): ReadonlySet<number> {
	if (sourceId === undefined) return hidden;
	if (hide === hidden.has(sourceId)) return hidden;
	const next = new Set(hidden);
	if (hide) next.add(sourceId);
	else next.delete(sourceId);
	return next;
}

/**
 * The non-healer line labels that are hidden after a legend click. Like
 * toggleHiddenHealer this is chart state kept outside Chart.js: svelte-chartjs
 * hands the chart fresh dataset objects whenever data or options change, and
 * Chart.js forgets a line's legend visibility when its dataset object changes.
 */
export function toggleHiddenLabel(hidden: ReadonlySet<string>, label: string): ReadonlySet<string> {
	const next = new Set(hidden);
	if (next.has(label)) next.delete(label);
	else next.add(label);
	return next;
}

/** Groups events by the chart point they fall on. */
export function bucketByIndex<T extends { timestamp: number }>(
	events: readonly T[],
	toIndex: (timestamp: number) => number
): Map<number, T[]> {
	const buckets = new Map<number, T[]>();
	for (const event of events) {
		const index = toIndex(event.timestamp);
		const current = buckets.get(index);
		if (current) current.push(event);
		else buckets.set(index, [event]);
	}
	return buckets;
}

/** Each boss ability id to its group; the first group that lists an id wins. */
export function indexBossAbilityGroups(
	groups: readonly BossAbilityGroup[]
): Map<number, BossAbilityGroup> {
	const byId = new Map<number, BossAbilityGroup>();
	for (const group of groups) {
		for (const id of group.ids) if (!byId.has(id)) byId.set(id, group);
	}
	return byId;
}

/** The ability ids of every group whose checkbox is ticked. */
export function enabledBossAbilityIds(
	groups: readonly BossAbilityGroup[],
	filters: Readonly<Record<string, boolean>>
): Set<number> {
	const ids = new Set<number>();
	for (const group of groups) {
		if (!filters[group.key]) continue;
		for (const id of group.ids) ids.add(id);
	}
	return ids;
}

/** Vertical offset per healer, so each healer's cooldown icons sit on their own row. */
export function healerIconOffsets(allHealers: readonly Player[]): Map<number, number> {
	const sorted = [...allHealers].sort((a, b) => a.name.localeCompare(b.name));
	return new Map(sorted.map((healer, index) => [healer.id, 20 + index * 30]));
}
