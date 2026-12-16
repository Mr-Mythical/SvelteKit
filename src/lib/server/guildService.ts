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
	saveGuildRoster,
	type ClaimedMember,
	type GuildRow,
	type LookupDue
} from '$lib/db/guilds';
import { saveCharacterLookups, type CharacterLookup } from '$lib/db/characterLookups';
import { getUserDb } from '$lib/db/userDb';
import type { UserDb } from '$lib/db/characterSnapshots';
import { weekStartFor } from '$lib/calculations/goalPlan';
import { blizzardReader, type GameDataGet } from './leaderboards';
import { fetchGuild, guildSlugCandidates, type GuildKey } from './guildRoster';
import { currentSeason, lookupSeasonProfile } from './seasonProfile';
import { logServerWarn } from './logger';

/** The roster is fetched again after this long. */
export const ROSTER_FRESH_MS = 24 * 60 * 60 * 1000;
/** After a failed roster fetch, the next try waits this long. */
export const ROSTER_RETRY_MS = 60 * 60 * 1000;
/**
 * While a guild page is open, a member is looked up again after this long, and
 * always once after each weekly reset.
 */
export const MEMBER_FRESH_MS = 6 * 60 * 60 * 1000;
/** A failed lookup (rate limit, outage) is tried again after this long instead. */
export const RETRY_AFTER_MS = 30 * 60 * 1000;
/**
 * Lookups per refresh call. Each costs one Battle.net request (the readers
 * below never retry), plus up to 4 for a roster (two slug spellings when the
 * guild is not stored yet), 2 for the season and 1 for the token: under 30 of
 * the free plan's 50 subrequests.
 */
export const REFRESH_BATCH = 20;
/**
 * Parallel Battle.net requests. Workers allow six open connections per
 * request, and the request's database client can hold two of them.
 */
const CONCURRENCY = 4;

export interface Readers {
	profile: GameDataGet;
	gameData: GameDataGet;
}

/**
 * Battle.net readers for guild and account lookups. They never retry a 429 or
 * 503, so each lookup costs exactly one subrequest and the budgets here hold;
 * a failed lookup is tried again after RETRY_AFTER_MS anyway.
 */
export function blizzardReaders(region: string): Readers {
	return {
		profile: blizzardReader(region, 'profile', { maxRetries: 0 }),
		gameData: blizzardReader(region, 'dynamic', { maxRetries: 0 })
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
		// Try again in an hour, not on every view or scheduled call. Best effort:
		// the stored copy is still worth serving when this write fails too.
		try {
			await delayRosterFetch(key, new Date(now.getTime() - ROSTER_FRESH_MS + ROSTER_RETRY_MS), db);
		} catch (error) {
			logServerWarn('guilds', 'could not delay roster fetch', errorCode(error));
		}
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

/**
 * Members due for a lookup: none succeeded within `freshMs` or since the
 * region's last reset, and none was tried in the last RETRY_AFTER_MS.
 */
export function lookupDue(region: string, now: Date, freshMs: number): LookupDue {
	const stale = Math.max(now.getTime() - freshMs, weekStartFor(region, now).getTime());
	return { staleBefore: new Date(stale), retryBefore: new Date(now.getTime() - RETRY_AFTER_MS) };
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
 * Ask Battle.net for the season profile of claimed characters of one region
 * and store the answers. A failed lookup is counted and stays marked as
 * tried. When the current season can't be read, every claimed member counts
 * as failed and is tried again later; only a failed save throws.
 */
export async function lookUpClaimed(
	region: string,
	claimed: ClaimedMember[],
	opts: { now: Date; db: UserDb; readers: Readers }
): Promise<{ updated: number; failed: number }> {
	const { now, db, readers } = opts;
	const season = await currentSeason(region, readers.gameData, now.getTime()).catch(
		(error: unknown) => {
			logServerWarn('guilds', `season lookup failed for ${region}`, errorCode(error));
			return null;
		}
	);
	if (!season) return { updated: 0, failed: claimed.length };

	const results = await inPool(claimed, CONCURRENCY, async (member) => ({
		member,
		result: await lookupSeasonProfile(readers.profile, member.realm, member.name, season.id)
	}));

	const lookups: CharacterLookup[] = [];
	let failed = 0;
	for (const { member, result } of results) {
		if (result.status === 'error') {
			failed += 1;
			continue;
		}
		lookups.push({
			key: { region: member.region, realm: member.realm, name: member.name },
			displayName: member.displayName,
			previous: member.runsAt ? { runs: member.runs ?? [], checkedAt: member.runsAt } : null,
			profile: result.status === 'ok' ? result.profile : null
		});
	}
	await saveCharacterLookups(lookups, now, { seasonStart: season.startsAt, db });
	return { updated: lookups.length, failed };
}

/**
 * Look up the next batch of members due for a lookup (see lookupDue). A
 * failed lookup leaves the member's last try at now, so a page that keeps
 * refreshing until nothing remains does not retry it in a loop.
 */
export async function refreshGuildMembers(
	key: GuildKey,
	limit: number = REFRESH_BATCH,
	opts: { now?: Date; db?: UserDb; readers?: Readers; freshMs?: number } = {}
): Promise<RefreshProgress> {
	const now = opts.now ?? new Date();
	const db = opts.db ?? getUserDb();
	const readers = opts.readers ?? blizzardReaders(key.region);
	const due = lookupDue(key.region, now, opts.freshMs ?? MEMBER_FRESH_MS);

	const claimed = await claimStaleMembers(key, due, limit, now, db);
	if (claimed.length === 0) {
		return { updated: 0, failed: 0, remaining: await countStaleMembers(key, due, db) };
	}
	const looked = await lookUpClaimed(key.region, claimed, { now, db, readers });
	return { ...looked, remaining: await countStaleMembers(key, due, db) };
}

/**
 * The scheduled job looks members up again after this long (pages use
 * MEMBER_FRESH_MS), and always once after each weekly reset.
 */
export const JOB_MEMBER_FRESH_MS = 4 * 60 * 60 * 1000;
/** Guilds opened within this long, or posted to Discord, are kept fresh by the job. */
export const TRACK_VIEWED_MS = 14 * 24 * 60 * 60 * 1000;
/** Battle.net requests a roster fetch costs (summary and roster). */
const ROSTER_COST = 2;
/** Requests outside the lookups: the season index and detail, and the token. */
const SETUP_COST = 3;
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
 * members of tracked guilds, spending at most `budget` Battle.net requests
 * (SETUP_COST of them kept for the season and token reads). Guilds with the
 * oldest roster go first.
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
			members: lookupDue(region, now, JOB_MEMBER_FRESH_MS),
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
	let left = budget - SETUP_COST;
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
			} catch (error) {
				// Battle.net or saving the roster failed. The guild comes due again
				// next call; its members are still looked up below. Database errors
				// are also logged in full where they happen.
				logServerWarn('guilds/job', `roster ${key.realm}/${key.slug} failed`, errorCode(error));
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
