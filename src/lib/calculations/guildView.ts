/**
 * Guild page figures from stored member data: the score leaderboard and this
 * week's biggest gains. Pure, so it is tested without a database.
 */
import type { BestRun } from './goalPlan';
import { weekStartFor } from './goalPlan';
import { characterPath } from './characterProfile';
import { memberKey } from './teamPlan';
import { isRegion } from './regions';
import { round1 } from './util';
import { isRealmSlug, realmSlug as toRealmSlug } from '$lib/realm';

export interface GuildKey {
	region: string;
	/** Realm slug of the guild. */
	realm: string;
	/** Battle.net guild slug. */
	slug: string;
}

/**
 * Lowercase key from URL parts or a typed guild name; null when they can't
 * name a guild. A typed name becomes a slug (spaces as hyphens); the guild
 * page sends a visitor on when Battle.net knows the guild by another slug.
 */
export function guildKeyFrom(region: string, realm: string, guild: string): GuildKey | null {
	const r = region.toLowerCase();
	if (!isRegion(r)) return null;
	// Seven EU realm slugs keep their accents ("chants-éternels"), so the realm
	// check takes any letter. NFC so a combining accent counts as part of it.
	const realmSlug = toRealmSlug(realm.normalize('NFC'));
	const slug = guild.trim().toLowerCase().replace(/\s+/g, '-');
	if (!isRealmSlug(realmSlug)) return null;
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
	/**
	 * Score gained this week, when recorded and at least 1 once rounded. A gain
	 * under 0.5 (a rescore, say) would show as "+0" on the page and in the
	 * Discord post, so it counts as no gain.
	 */
	weekGain: number | null;
	/**
	 * When the gain counts from, if not from the reset: the member was first
	 * checked after playing this week (or by a check shortly before the reset).
	 */
	gainSince: Date | null;
	/** Highest timed key this season. */
	bestTimed: number | null;
}

export interface GuildView {
	/** Visible members, any level. */
	memberCount: number;
	/** Max-level members (the ones ranked and looked up). */
	maxLevelCount: number;
	/** Max-level members looked up since the reset and within the refresh window. */
	checkedCount: number;
	/** Max-level members due for a lookup (not up to date, and no try in the retry window). */
	pendingCount: number;
	leaderboard: LeaderboardEntry[];
	/** Max-level members Battle.net reports no Mythic+ score for this season. */
	unscored: { key: string; href: string; displayName: string; className: string | null }[];
	gainers: LeaderboardEntry[];
}

export function buildGuildView(
	region: string,
	members: GuildMemberData[],
	opts: {
		now: Date;
		minLevel: number;
		/** Start of the week the gains are for. */
		weekStart: Date;
		/** A lookup older than this, or from before the current reset, is out of date. */
		freshMs: number;
		/** A failed lookup is tried again after this long. */
		retryMs: number;
		maxGainers?: number;
	}
): GuildView {
	const maxLevel = members.filter((m) => m.level >= opts.minLevel);
	const resetMs = weekStartFor(region, opts.now).getTime();
	const upToDate = Math.max(opts.now.getTime() - opts.freshMs, resetMs);
	const retryAfter = opts.now.getTime() - opts.retryMs;
	const weekMs = opts.weekStart.getTime();

	const leaderboard: LeaderboardEntry[] = [];
	const unscored: GuildView['unscored'] = [];

	for (const m of maxLevel) {
		const key = memberKey({ region, realm: m.realm, name: m.name });
		const href = characterPath(region, m.realm, m.name);
		if (m.score !== null && m.score > 0) {
			const gain = m.week ? round1(m.week.endScore - m.week.baselineScore) : null;
			const timed = (m.runs ?? []).filter((r) => r.num_keystone_upgrades > 0);
			const weekGain = gain !== null && Math.round(gain) >= 1 ? gain : null;
			leaderboard.push({
				key,
				href,
				displayName: m.displayName,
				className: m.className,
				specName: m.specName,
				score: m.score,
				weekGain,
				gainSince:
					weekGain !== null && m.week && m.week.baselineAt.getTime() !== weekMs
						? m.week.baselineAt
						: null,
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
		checkedCount: maxLevel.filter((m) => m.lookedUpAt && m.lookedUpAt.getTime() >= upToDate).length,
		pendingCount: maxLevel.filter(
			(m) =>
				!(m.lookedUpAt && m.lookedUpAt.getTime() >= upToDate) &&
				!(m.attemptedAt && m.attemptedAt.getTime() >= retryAfter)
		).length,
		leaderboard,
		unscored,
		gainers
	};
}
