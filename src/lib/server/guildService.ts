/**
 * Guild pages: keep a guild's roster and its members' scores fresh enough to
 * show, a small batch of Battle.net lookups at a time. Used by the guild page,
 * its refresh endpoint and the scheduled guild job.
 */
import {
	claimStaleMembers,
	countStaleMembers,
	delayRosterFetch,
	getGuild,
	guildsDue,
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
/** After a failed roster fetch, the next try waits this long. */
export const ROSTER_RETRY_MS = 60 * 60 * 1000;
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

/**
 * Why a guild couldn't be loaded: Battle.net didn't answer, or storing the
 * roster it sent failed. `code` is safe to show: Battle.net's HTTP status, a
 * Postgres error code, or the name of the error.
 */
export class GuildLoadError extends Error {
	constructor(
		readonly step: 'battlenet' | 'save',
		readonly code: string,
		cause: unknown
	) {
		super(`guild ${step} failed (${code})`, { cause });
		this.name = 'GuildLoadError';
	}
}

/** Error names that say nothing about the cause. */
const GENERIC_NAMES = new Set(['Error', 'DrizzleQueryError', 'GuildLoadError', 'TypeError']);

/** Runtime errors known by their message, which is never shown as it is. */
const KNOWN_MESSAGES: [RegExp, string][] = [
	[/network connection lost/i, 'NETWORK_LOST'],
	[/too many subrequests/i, 'TOO_MANY_SUBREQUESTS'],
	[/timed out|timeout/i, 'TIMEOUT'],
	[/exceeded/i, 'LIMIT_EXCEEDED']
];

/**
 * A short code for an error, safe to show: a Postgres SQLSTATE or postgres.js
 * code (e.g. 57014, CONNECTION_CLOSED), Battle.net's HTTP status, or a known
 * runtime error. Looks through wrappers such as Drizzle's, whose message holds
 * the query and its values and is never used.
 */
export function errorCode(error: unknown): string {
	if (error instanceof GuildLoadError) return error.code;
	const chain: Record<string, unknown>[] = [];
	for (
		let e = error;
		e && typeof e === 'object' && chain.length < 5;
		e = (e as { cause?: unknown }).cause
	) {
		chain.push(e as Record<string, unknown>);
	}
	for (const e of chain) {
		if (typeof e.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(e.code)) return e.code;
	}
	for (const e of chain) {
		const message = typeof e.message === 'string' ? e.message : '';
		if (message.startsWith('Failed query:')) continue;
		const status = message.match(/^Blizzard (\d{3}) /);
		if (status) return status[1];
		for (const [pattern, code] of KNOWN_MESSAGES) if (pattern.test(message)) return code;
	}
	for (const e of chain) {
		if (typeof e.name === 'string' && /^\w{1,40}$/.test(e.name) && !GENERIC_NAMES.has(e.name)) {
			return e.name;
		}
	}
	return 'unknown';
}

export type LoadedGuild =
	| { kind: 'ok'; guild: GuildRow; stale: boolean }
	/** Found under another slug (e.g. without an apostrophe): send the visitor there. */
	| { kind: 'moved'; key: GuildKey }
	| { kind: 'missing' };

/**
 * The stored guild, fetching the roster from Battle.net when it is missing or
 * older than a day. When the fetch fails, or Battle.net no longer returns a
 * guild it returned before (it drops inactive guilds at times), the stored
 * copy is served as `stale`; with no stored copy a failure throws.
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
	const serveStored = async (guild: GuildRow): Promise<LoadedGuild> => {
		// Try again in an hour, not on every view or scheduled call.
		await delayRosterFetch(key, new Date(now.getTime() - ROSTER_FRESH_MS + ROSTER_RETRY_MS), db);
		return { kind: 'ok', guild, stale: true };
	};
	let fetched;
	try {
		fetched = await fetchGuild(
			readers.profile,
			key.realm,
			stored ? [key.slug] : guildSlugCandidates(key.slug)
		);
	} catch (error) {
		if (stored) return serveStored(stored);
		throw new GuildLoadError('battlenet', errorCode(error), error);
	}
	if (!fetched) return stored ? serveStored(stored) : { kind: 'missing' };
	if (fetched.slug !== key.slug) return { kind: 'moved', key: { ...key, slug: fetched.slug } };

	try {
		await saveGuildRoster(key, fetched, now, db);
	} catch (error) {
		throw new GuildLoadError('save', errorCode(error), error);
	}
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

/** The scheduled job looks members up again after this long (pages use MEMBER_FRESH_MS). */
export const JOB_MEMBER_FRESH_MS = 20 * 60 * 60 * 1000;
/** Guilds opened within this long, or posted to Discord, are kept fresh by the job. */
export const TRACK_VIEWED_MS = 14 * 24 * 60 * 60 * 1000;
/** Battle.net requests a roster fetch costs (summary and roster). */
const ROSTER_COST = 2;
/** Guilds read per scheduled call; more are left for the next call. */
const GUILDS_PER_CALL = 25;

export interface GuildJobResult {
	/** Guilds worked on in this call. */
	guilds: number;
	/** Rosters fetched again. */
	rosters: number;
	updated: number;
	failed: number;
	/** More is due: call again. */
	remaining: boolean;
}

/**
 * One call of the scheduled guild refresh: fetch old rosters and look up
 * members of tracked guilds, spending at most `budget` Battle.net requests.
 * Guilds with the oldest roster go first.
 */
export async function refreshTrackedGuilds(
	region: string,
	budget: number,
	opts: { now?: Date; db?: UserDb; readers?: Readers } = {}
): Promise<GuildJobResult> {
	const now = opts.now ?? new Date();
	const db = opts.db ?? getUserDb();
	const readers = opts.readers ?? blizzardReaders(region);
	const due = await guildsDue(
		region,
		{
			viewedAfter: new Date(now.getTime() - TRACK_VIEWED_MS),
			rosterBefore: new Date(now.getTime() - ROSTER_FRESH_MS),
			membersBefore: new Date(now.getTime() - JOB_MEMBER_FRESH_MS),
			limit: GUILDS_PER_CALL
		},
		db
	);

	const result: GuildJobResult = {
		guilds: 0,
		rosters: 0,
		updated: 0,
		failed: 0,
		remaining: due.length === GUILDS_PER_CALL
	};
	let left = budget;
	for (const guild of due) {
		const key = { region, realm: guild.realm, slug: guild.slug };
		const rosterDue = now.getTime() - guild.rosterAt.getTime() >= ROSTER_FRESH_MS;
		if (left < (rosterDue ? ROSTER_COST + 1 : 1)) {
			result.remaining = true;
			break;
		}
		result.guilds += 1;
		if (rosterDue) {
			left -= ROSTER_COST;
			try {
				const loaded = await loadGuild(key, { now, db, readers });
				if (loaded.kind === 'ok' && !loaded.stale) result.rosters += 1;
			} catch {
				// Battle.net is down: the members below fail the same way and are retried.
			}
		}
		const progress = await refreshGuildMembers(key, left, {
			now,
			db,
			readers,
			freshMs: JOB_MEMBER_FRESH_MS
		});
		left -= progress.updated + progress.failed;
		result.updated += progress.updated;
		result.failed += progress.failed;
		if (progress.remaining > 0) {
			result.remaining = true;
			break;
		}
	}
	return result;
}
