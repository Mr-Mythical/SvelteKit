/**
 * Everything the This week page and the Discord /week command show for a
 * region: when each region resets, this week's affixes, the season title
 * cutoff with its trend, and the highest keys timed since the reset.
 * Raider.IO parts fall back to null; the page shows what it has.
 */
import { weekStartFor } from '$lib/calculations/goalPlan';
import {
	keystoneUpgrades,
	nextResetFor,
	RESET_REGIONS,
	type WeekAffix
} from '$lib/calculations/mythicWeek';
import type { TitleRegion } from '$lib/calculations/titleCutoff';
import { characterPath } from '$lib/calculations/characterProfile';
import { seasonDungeon } from '$lib/data/season';
import type { SpecRole } from '$lib/data/specIds';
import { hiddenAmong } from '$lib/db/publicProfiles';
import { topRunsSince } from '$lib/db/weeklyRuns';
import { getRegionTitle, getWeekAffixes, type RegionTitle } from './raiderioSeason';
import { realmName } from './siteSearch';
import { memoryCacheGetOrSet } from './memoryCache';
import { logServerError } from './logger';

export const TOP_RUNS_SHOWN = 20;
const TOP_RUNS_TTL_MS = 5 * 60 * 1000;

export interface WeekRunMember {
	displayName: string;
	className: string | null;
	specName: string | null;
	role: SpecRole | null;
	realmName: string;
	href: string;
}

export interface WeekTopRun {
	id: number;
	dungeon: string;
	shortName: string;
	level: number;
	/** 1 to 3. */
	upgrades: number;
	durationMs: number;
	timerMs: number;
	/** ISO. */
	completedAt: string;
	members: WeekRunMember[];
}

export interface WeekSummary {
	region: TitleRegion;
	/** ISO start of this week in the region. */
	weekStart: string;
	/** Next reset in every region, ISO. */
	resets: { region: TitleRegion; at: string }[];
	/** Null when Raider.IO couldn't be reached. */
	affixes: WeekAffix[] | null;
	title: RegionTitle | null;
	/** Null when the database couldn't be read. */
	topRuns: WeekTopRun[] | null;
}

/** A cached member, with the realm slug and name its hidden state is looked up by. */
type CachedMember = WeekRunMember & { realm: string; name: string };
type CachedRun = Omit<WeekTopRun, 'members'> & { members: CachedMember[] };

/**
 * Highest keys timed in the region since the reset. The runs are kept for a
 * few minutes, but hidden characters are dropped on every call: a player who
 * hides their page leaves the list at once, not when the entry expires.
 */
export async function loadTopRuns(
	region: TitleRegion,
	weekStart: Date,
	limit = TOP_RUNS_SHOWN
): Promise<WeekTopRun[] | null> {
	try {
		const runs = await memoryCacheGetOrSet<CachedRun[]>(
			`week:top:${region}:${weekStart.toISOString()}:${limit}`,
			TOP_RUNS_TTL_MS,
			async () => {
				const runs = await topRunsSince(region, weekStart, limit);
				return runs.flatMap((run) => {
					const dungeon = seasonDungeon(run.dungeonId);
					if (!dungeon) return [];
					return [
						{
							id: run.id,
							dungeon: dungeon.name,
							shortName: dungeon.shortName,
							level: run.level,
							upgrades: keystoneUpgrades(run.durationMs, dungeon.timerMs),
							durationMs: run.durationMs,
							timerMs: dungeon.timerMs,
							completedAt: run.completedAt.toISOString(),
							members: run.members.map((m) => ({
								realm: m.realm,
								name: m.name,
								displayName: m.displayName,
								className: m.className,
								specName: m.specName,
								role: m.role,
								realmName: realmName(region, m.realm),
								href: characterPath(region, m.realm, m.name)
							}))
						}
					];
				});
			}
		);
		const keys = runs.flatMap((run) =>
			run.members.map((m) => ({ region, realm: m.realm, name: m.name }))
		);
		// If this lookup fails the runs are not shown at all, rather than risk
		// showing a hidden character.
		const hidden = keys.length > 0 ? await hiddenAmong(keys) : new Set<string>();
		return runs.map((run) => ({
			...run,
			members: run.members
				.filter((m) => !hidden.has(`${region}:${m.realm}:${m.name}`))
				.map(({ realm: _realm, name: _name, ...member }) => member)
		}));
	} catch (error) {
		logServerError('weekSummary', `top runs for ${region} failed`, error);
		return null;
	}
}

export async function loadWeekSummary(
	region: TitleRegion,
	now: Date = new Date()
): Promise<WeekSummary> {
	const weekStart = weekStartFor(region, now);
	const [affixes, title, topRuns] = await Promise.all([
		getWeekAffixes(region, now),
		getRegionTitle(region, now),
		loadTopRuns(region, weekStart)
	]);
	return {
		region,
		weekStart: weekStart.toISOString(),
		resets: RESET_REGIONS.map((r) => ({ region: r, at: nextResetFor(r, now).toISOString() })),
		affixes: affixes?.affixes ?? null,
		title,
		topRuns
	};
}
