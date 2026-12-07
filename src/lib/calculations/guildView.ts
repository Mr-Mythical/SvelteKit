/**
 * Guild page figures from stored member data: the score leaderboard, this
 * week's biggest gains, and which keys help the most members. Pure, so the
 * page can recompute the key plan in the browser when the level changes.
 */
import { dungeons } from '$lib/types/dungeons';
import type { BestRun } from './goalPlan';
import { KEYSTONE_SCORING, scoreFormula } from './keystoneCalculations';
import { characterPath } from './characterProfile';
import { memberKey } from './teamPlan';

export interface GuildKey {
	region: string;
	/** Realm slug of the guild. */
	realm: string;
	/** Battle.net guild slug. */
	slug: string;
}

const REGIONS = new Set(['us', 'eu', 'kr', 'tw']);

/**
 * Lowercase key from URL parts or a typed guild name; null when they can't
 * name a guild. A typed name becomes a slug (spaces as hyphens); the guild
 * page sends a visitor on when Battle.net knows the guild by another slug.
 */
export function guildKeyFrom(region: string, realm: string, guild: string): GuildKey | null {
	const r = region.toLowerCase();
	if (!REGIONS.has(r)) return null;
	const realmSlug = realm.trim().toLowerCase().replace(/\s+/g, '-').replace(/'/g, '');
	const slug = guild.trim().toLowerCase().replace(/\s+/g, '-');
	if (!/^[a-z0-9-]{1,64}$/.test(realmSlug)) return null;
	if (!/^[\p{L}\p{N}'’-]{2,64}$/u.test(slug)) return null;
	return { region: r, realm: realmSlug, slug };
}

export function guildPath(key: GuildKey): string {
	return `/guild/${key.region}/${encodeURIComponent(key.realm)}/${encodeURIComponent(key.slug)}`;
}

export interface GuildMemberData {
	realm: string;
	name: string;
	displayName: string;
	className: string | null;
	specName: string | null;
	level: number;
	rank: number;
	score: number | null;
	runs: BestRun[] | null;
	/** Last successful Battle.net lookup of score and runs. */
	lookedUpAt: Date | null;
	/** Last lookup attempt, failed ones included. */
	attemptedAt: Date | null;
	week: { baselineScore: number; baselineAt: Date; endScore: number } | null;
}

export interface LeaderboardEntry {
	key: string;
	href: string;
	displayName: string;
	className: string | null;
	specName: string | null;
	score: number;
	/** Score gained this week, when recorded and above zero. */
	weekGain: number | null;
	/** Highest timed key this season. */
	bestTimed: number | null;
}

export interface GuildPlayer {
	key: string;
	href: string;
	displayName: string;
	className: string | null;
	/** Best level and score per season dungeon, in `dungeons` order (0 = no run). */
	levels: number[];
	scores: number[];
}

export interface GuildView {
	/** Visible members, any level. */
	memberCount: number;
	/** Max-level members (the ones ranked and looked up). */
	maxLevelCount: number;
	/** Max-level members looked up recently enough to count as up to date. */
	checkedCount: number;
	/** Max-level members due for a lookup (never tried, or not for a while). */
	pendingCount: number;
	leaderboard: LeaderboardEntry[];
	/** Max-level members Battle.net reports no Mythic+ score for this season. */
	unscored: { key: string; href: string; displayName: string; className: string | null }[];
	gainers: LeaderboardEntry[];
	players: GuildPlayer[];
}

function round1(n: number): number {
	return Math.round(n * 10) / 10;
}

export function buildGuildView(
	region: string,
	members: GuildMemberData[],
	opts: { now: Date; minLevel: number; freshMs: number; maxGainers?: number }
): GuildView {
	const maxLevel = members.filter((m) => m.level >= opts.minLevel);
	const freshAfter = opts.now.getTime() - opts.freshMs;

	const leaderboard: LeaderboardEntry[] = [];
	const unscored: GuildView['unscored'] = [];
	const players: GuildPlayer[] = [];

	for (const m of maxLevel) {
		const key = memberKey({ region, realm: m.realm, name: m.name });
		const href = characterPath(region, m.realm, m.name);
		if (m.score !== null && m.score > 0) {
			const gain = m.week ? round1(m.week.endScore - m.week.baselineScore) : null;
			const timed = (m.runs ?? []).filter((r) => r.num_keystone_upgrades > 0);
			leaderboard.push({
				key,
				href,
				displayName: m.displayName,
				className: m.className,
				specName: m.specName,
				score: m.score,
				weekGain: gain !== null && gain > 0 ? gain : null,
				bestTimed: timed.length ? Math.max(...timed.map((r) => r.mythic_level)) : null
			});
			if (m.runs && m.runs.length > 0) {
				const levels = dungeons.map(
					(d) => m.runs!.find((r) => r.dungeon === d.value)?.mythic_level ?? 0
				);
				const scores = dungeons.map((d) =>
					round1(m.runs!.find((r) => r.dungeon === d.value)?.score ?? 0)
				);
				players.push({
					key,
					href,
					displayName: m.displayName,
					className: m.className,
					levels,
					scores
				});
			}
		} else if (m.lookedUpAt) {
			unscored.push({ key, href, displayName: m.displayName, className: m.className });
		}
	}

	leaderboard.sort((a, b) => b.score - a.score || a.displayName.localeCompare(b.displayName));
	unscored.sort((a, b) => a.displayName.localeCompare(b.displayName));
	const gainers = leaderboard
		.filter((e) => e.weekGain !== null)
		.sort((a, b) => b.weekGain! - a.weekGain! || b.score - a.score)
		.slice(0, opts.maxGainers ?? 10);

	return {
		memberCount: members.length,
		maxLevelCount: maxLevel.length,
		checkedCount: maxLevel.filter((m) => m.lookedUpAt && m.lookedUpAt.getTime() >= freshAfter)
			.length,
		pendingCount: maxLevel.filter((m) => !m.attemptedAt || m.attemptedAt.getTime() < freshAfter)
			.length,
		leaderboard,
		unscored,
		gainers,
		players
	};
}

function median(values: number[]): number {
	const sorted = values.slice().sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** A player's usual key: the median of their best levels (0 without runs). */
export function usualLevel(player: Pick<GuildPlayer, 'levels'>): number {
	const done = player.levels.filter((l) => l > 0);
	return done.length ? median(done) : 0;
}

/** One above the guild's typical usual key, within the planner's range. */
export function suggestGuildLevel(players: GuildPlayer[]): number {
	const usual = players.map(usualLevel).filter((l) => l > 0);
	if (usual.length === 0) return KEYSTONE_SCORING.MIN_TIMED_LEVEL;
	return Math.min(
		KEYSTONE_SCORING.MAX_LEVEL_SEARCH,
		Math.max(KEYSTONE_SCORING.MIN_TIMED_LEVEL, Math.round(median(usual)) + 1)
	);
}

export interface GuildKeyRow {
	dungeon: string;
	shortName: string;
	/** Members who gain score by timing this dungeon at the level, biggest gain first. */
	gainers: {
		key: string;
		href: string;
		displayName: string;
		className: string | null;
		gain: number;
	}[];
	total: number;
}

/**
 * Members within reach of a key gain if it is timed: their usual key is at
 * most this many levels below it.
 */
export const KEY_REACH = 2;

/**
 * Dungeons ranked by how many members gain score from timing them at
 * `level`, then by total score gained. Members whose usual key is more than
 * KEY_REACH levels lower are left out: they are unlikely to time it.
 */
export function guildKeysAtLevel(players: GuildPlayer[], level: number): GuildKeyRow[] {
	const timedScore = scoreFormula(level, 1);
	const inReach = players.filter((p) => usualLevel(p) >= level - KEY_REACH);
	return dungeons
		.map((d, i) => {
			const gainers = inReach
				.map((p) => ({
					key: p.key,
					href: p.href,
					displayName: p.displayName,
					className: p.className,
					gain: round1(Math.max(0, timedScore - p.scores[i]))
				}))
				.filter((g) => g.gain > 0)
				.sort((a, b) => b.gain - a.gain);
			return {
				dungeon: d.value,
				shortName: d.short_name,
				gainers,
				total: round1(gainers.reduce((sum, g) => sum + g.gain, 0))
			};
		})
		.sort((a, b) => b.gainers.length - a.gainers.length || b.total - a.total);
}

/** Team planner link for up to five of a dungeon's gainers at the level. */
export function teamLinkFor(row: GuildKeyRow, level: number): string {
	const params = new URLSearchParams();
	for (const g of row.gainers.slice(0, 5)) params.append('m', g.key);
	params.set('level', String(level));
	return `/team?${params}`;
}
