/**
 * Guild page figures from stored member data: the score leaderboard and this
 * week's biggest gains. Pure, so it is tested without a database.
 */
import type { BestRun } from './goalPlan';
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
		gainers
	};
}
