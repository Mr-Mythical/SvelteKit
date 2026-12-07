/**
 * Guild pages: keep a guild's roster and its members' scores fresh enough to
 * show, a small batch of Battle.net lookups at a time. Used by the guild page,
 * its refresh endpoint and the scheduled guild job.
 */
import {
	claimStaleMembers,
	countStaleMembers,
	getGuild,
	releaseClaims,
	saveGuildRoster,
	saveMemberLookups,
	type ClaimedMember,
	type GuildRow,
	type MemberLookup
} from '$lib/db/guilds';
import { getUserDb } from '$lib/db/userDb';
import type { UserDb } from '$lib/db/characterSnapshots';
import { blizzardReader, type GameDataGet } from './leaderboards';
import { fetchGuild, guildSlugCandidates, type GuildKey } from './guildRoster';
import { currentSeasonId, lookupSeasonProfile } from './seasonProfile';

/** The roster is fetched again after this long. */
export const ROSTER_FRESH_MS = 24 * 60 * 60 * 1000;
/** A member's score and runs are looked up again after this long. */
export const MEMBER_FRESH_MS = 12 * 60 * 60 * 1000;
/** A failed lookup (rate limit, outage) is tried again after this long instead. */
export const RETRY_AFTER_MS = 30 * 60 * 1000;
/** Lookups per refresh call: stays well under Workers' subrequest limit. */
export const REFRESH_BATCH = 20;
/** Parallel Battle.net requests (Workers allow six open connections). */
const CONCURRENCY = 5;

export interface Readers {
	profile: GameDataGet;
	gameData: GameDataGet;
}

export function blizzardReaders(region: string): Readers {
	return {
		profile: blizzardReader(region, 'profile'),
		gameData: blizzardReader(region, 'dynamic')
	};
}

export type LoadedGuild =
	| { kind: 'ok'; guild: GuildRow; stale: boolean }
	/** Found under another slug (e.g. without an apostrophe): send the visitor there. */
	| { kind: 'moved'; key: GuildKey }
	| { kind: 'missing' };

/**
 * The stored guild, fetching the roster from Battle.net when it is missing or
 * older than a day. A failed fetch serves the stored copy (`stale`), or throws
 * when there is none.
 */
export async function loadGuild(
	key: GuildKey,
	opts: { now?: Date; db?: UserDb; readers?: Readers } = {}
): Promise<LoadedGuild> {
	const now = opts.now ?? new Date();
	const db = opts.db ?? getUserDb();
	const stored = await getGuild(key, db);
	if (stored && now.getTime() - stored.rosterAt.getTime() < ROSTER_FRESH_MS) {
		return { kind: 'ok', guild: stored, stale: false };
	}

	const readers = opts.readers ?? blizzardReaders(key.region);
	let fetched;
	try {
		fetched = await fetchGuild(
			readers.profile,
			key.realm,
			stored ? [key.slug] : guildSlugCandidates(key.slug)
		);
	} catch (error) {
		if (stored) return { kind: 'ok', guild: stored, stale: true };
		throw error;
	}
	if (!fetched) return { kind: 'missing' };
	if (fetched.slug !== key.slug) return { kind: 'moved', key: { ...key, slug: fetched.slug } };

	await saveGuildRoster(key, fetched, now, db);
	const saved = await getGuild(key, db);
	return saved ? { kind: 'ok', guild: saved, stale: false } : { kind: 'missing' };
}

async function inPool<T, R>(items: T[], size: number, run: (item: T) => Promise<R>): Promise<R[]> {
	const results: R[] = new Array(items.length);
	let next = 0;
	const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
		while (next < items.length) {
			const index = next++;
			results[index] = await run(items[index]);
		}
	});
	await Promise.all(workers);
	return results;
}

export interface RefreshProgress {
	/** Members looked up in this call (a score, or confirmed no score this season). */
	updated: number;
	/** Lookups that failed (rate limit, outage); they are tried again later. */
	failed: number;
	/** Max-level members still waiting for a check. */
	remaining: number;
}

/**
 * Look up the next batch of members whose score is missing or old. Members
 * whose lookup fails count as due again after RETRY_AFTER_MS, so a page that
 * keeps refreshing until nothing remains does not retry them in a loop.
 */
export async function refreshGuildMembers(
	key: GuildKey,
	limit: number = REFRESH_BATCH,
	opts: { now?: Date; db?: UserDb; readers?: Readers; freshMs?: number } = {}
): Promise<RefreshProgress> {
	const now = opts.now ?? new Date();
	const db = opts.db ?? getUserDb();
	const readers = opts.readers ?? blizzardReaders(key.region);
	const freshMs = opts.freshMs ?? MEMBER_FRESH_MS;
	const staleBefore = new Date(now.getTime() - freshMs);
	// An attempt time that turns stale RETRY_AFTER_MS from now.
	const retryMark = new Date(now.getTime() - freshMs + RETRY_AFTER_MS);

	const claimed = await claimStaleMembers(key, staleBefore, limit, now, db);
	if (claimed.length === 0) {
		return { updated: 0, failed: 0, remaining: await countStaleMembers(key, staleBefore, db) };
	}

	let seasonId: number | null;
	try {
		seasonId = await currentSeasonId(key.region, readers.gameData, now.getTime());
		if (seasonId === null) throw new Error('No current Mythic+ season');
	} catch (error) {
		await releaseClaims(claimed, retryMark, db);
		throw error;
	}

	const season = seasonId;
	const results = await inPool(claimed, CONCURRENCY, async (member) => ({
		member,
		result: await lookupSeasonProfile(readers.profile, member.realm, member.name, season)
	}));

	const lookups: MemberLookup[] = [];
	const failed: ClaimedMember[] = [];
	for (const { member, result } of results) {
		if (result.status === 'error') failed.push(member);
		else lookups.push({ member, profile: result.status === 'ok' ? result.profile : null });
	}
	await saveMemberLookups(lookups, now, db);
	await releaseClaims(failed, retryMark, db);

	return {
		updated: lookups.length,
		failed: failed.length,
		remaining: await countStaleMembers(key, staleBefore, db)
	};
}
