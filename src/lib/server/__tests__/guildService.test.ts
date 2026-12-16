import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
	getGuild: vi.fn(),
	saveGuildRoster: vi.fn(),
	claimStaleMembers: vi.fn(),
	countStaleMembers: vi.fn(),
	delayRosterFetch: vi.fn(),
	guildsDue: vi.fn()
}));
const lookups = vi.hoisted(() => ({ saveCharacterLookups: vi.fn() }));
vi.mock('$lib/db/guilds', () => db);
vi.mock('$lib/db/characterLookups', () => lookups);
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => ({}) }));
vi.mock('$lib/auth/blizzardTokenCache', () => ({ getOrRefreshBlizzardAccessToken: vi.fn() }));

import {
	blizzardReaders,
	errorCode,
	GuildLoadError,
	JOB_MEMBER_FRESH_MS,
	loadGuild,
	lookupDue,
	MEMBER_FRESH_MS,
	refreshGuildMembers,
	refreshTrackedGuilds,
	RETRY_AFTER_MS,
	ROSTER_FRESH_MS,
	ROSTER_RETRY_MS
} from '../guildService';
import { clearSeasonCache } from '../seasonProfile';

const now = new Date('2026-12-07T12:00:00Z');
const key = { region: 'eu', realm: 'tarren-mill', slug: 'pugs-anonymous' };
const stored = (ageMs: number) => ({
	...key,
	name: 'Pugs Anonymous',
	realmName: 'Tarren Mill',
	faction: 'HORDE',
	rosterAt: new Date(now.getTime() - ageMs),
	firstSeenAt: now,
	lastViewedAt: now
});

function profileReader(guildSlug = 'pugs-anonymous') {
	return vi.fn(async (path: string) => {
		if (path.startsWith(`/data/wow/guild/tarren-mill/${guildSlug}`)) {
			return path.endsWith('/roster') ? { members: [] } : { name: 'Pugs Anonymous' };
		}
		if (path.includes('/data/wow/guild/')) return null;
		if (path.includes('/jaina/')) return null;
		if (path.includes('/velen/')) throw new Error('429');
		return { mythic_rating: { rating: 2500 }, best_runs: [] };
	});
}
const gameData = vi.fn(async () => ({ current_season: { id: 17 } }));

beforeEach(() => {
	vi.clearAllMocks();
	clearSeasonCache();
});

describe('loadGuild', () => {
	it('serves a fresh stored roster without calling Battle.net', async () => {
		db.getGuild.mockResolvedValue(stored(60_000));
		const profile = profileReader();
		const loaded = await loadGuild(key, { now, readers: { profile, gameData } });
		expect(loaded).toMatchObject({ kind: 'ok', stale: false });
		expect(profile).not.toHaveBeenCalled();
	});

	it('fetches and stores an unknown or old guild', async () => {
		db.getGuild.mockResolvedValueOnce(null).mockResolvedValueOnce(stored(0));
		const loaded = await loadGuild(key, { now, readers: { profile: profileReader(), gameData } });
		expect(db.saveGuildRoster).toHaveBeenCalledWith(
			key,
			expect.objectContaining({ slug: 'pugs-anonymous' }),
			now,
			expect.anything()
		);
		expect(loaded.kind).toBe('ok');
	});

	it('sends a typed name to the slug Battle.net knows', async () => {
		db.getGuild.mockResolvedValue(null);
		const loaded = await loadGuild(
			{ ...key, slug: "pugs'-anonymous" },
			{ now, readers: { profile: profileReader('pugs-anonymous'), gameData } }
		);
		expect(loaded).toEqual({ kind: 'moved', key });
		expect(db.saveGuildRoster).not.toHaveBeenCalled();
	});

	it('serves the stored copy when Battle.net fails, and reports a missing guild', async () => {
		db.getGuild.mockResolvedValue(stored(ROSTER_FRESH_MS + 1));
		const failing = vi.fn(async () => {
			throw new Error('503');
		});
		expect(await loadGuild(key, { now, readers: { profile: failing, gameData } })).toMatchObject({
			kind: 'ok',
			stale: true
		});

		db.getGuild.mockResolvedValue(null);
		await expect(
			loadGuild(key, { now, readers: { profile: failing, gameData } })
		).rejects.toThrow();
		expect(
			await loadGuild(key, { now, readers: { profile: profileReader('other'), gameData } })
		).toEqual({ kind: 'missing' });
	});

	it('says which step failed: Battle.net, with its status, or saving the roster', async () => {
		db.getGuild.mockResolvedValue(null);
		const blizzard503 = vi.fn(async () => {
			throw new Error('Blizzard 503 for /data/wow/guild/tarren-mill/pugs-anonymous');
		});
		const fetchFailure = await loadGuild(key, {
			now,
			readers: { profile: blizzard503, gameData }
		}).catch((error: unknown) => error);
		expect(fetchFailure).toBeInstanceOf(GuildLoadError);
		expect(fetchFailure).toMatchObject({ step: 'battlenet', code: '503' });

		const postgresError = Object.assign(new Error('canceling statement due to statement timeout'), {
			code: '57014'
		});
		db.saveGuildRoster.mockRejectedValueOnce(postgresError);
		const saveFailure = await loadGuild(key, {
			now,
			readers: { profile: profileReader(), gameData }
		}).catch((error: unknown) => error);
		expect(saveFailure).toMatchObject({ step: 'save', code: '57014' });
	});
});

describe('errorCode', () => {
	it('finds a Postgres code under a Drizzle wrapper, never showing the query', () => {
		const cause = Object.assign(new Error('duplicate key value'), { code: '23505' });
		const wrapped = Object.assign(new Error('Failed query: insert into "guild_members" ...'), {
			name: 'DrizzleQueryError',
			cause
		});
		expect(errorCode(wrapped)).toBe('23505');
	});

	it('names runtime errors by a known message or their name', () => {
		expect(errorCode(new Error('Network connection lost.'))).toBe('NETWORK_LOST');
		expect(errorCode(new Error('Too many subrequests.'))).toBe('TOO_MANY_SUBREQUESTS');
		expect(errorCode(Object.assign(new Error('x'), { name: 'AbortError' }))).toBe('AbortError');
		expect(errorCode(Object.assign(new Error('closed'), { code: 'CONNECTION_CLOSED' }))).toBe(
			'CONNECTION_CLOSED'
		);
		const query = Object.assign(new Error('Failed query: select 1 -- timeout'), {
			name: 'DrizzleQueryError'
		});
		expect(errorCode(query)).toBe('unknown');
		expect(errorCode('nope')).toBe('unknown');
	});
});

describe('lookupDue', () => {
	// EU resets on Wednesday 04:00 UTC; `now` is the Monday after.
	const reset = new Date('2026-12-02T04:00:00Z');

	it('is due after the refresh window, or a failed try after RETRY_AFTER_MS', () => {
		expect(lookupDue('eu', now, MEMBER_FRESH_MS)).toEqual({
			staleBefore: new Date(now.getTime() - MEMBER_FRESH_MS),
			retryBefore: new Date(now.getTime() - RETRY_AFTER_MS)
		});
	});

	it('is due for everyone not looked up since the reset', () => {
		const justAfter = new Date(reset.getTime() + 60 * 60 * 1000);
		expect(lookupDue('eu', justAfter, MEMBER_FRESH_MS).staleBefore).toEqual(reset);
		expect(lookupDue('eu', justAfter, JOB_MEMBER_FRESH_MS).staleBefore).toEqual(reset);
	});
});

describe('refreshGuildMembers', () => {
	const checkedAt = new Date(now.getTime() - 7 * 60 * 60 * 1000);
	const member = (name: string, runsAt: Date | null = checkedAt) => ({
		region: 'eu',
		realm: 'tarren-mill',
		name,
		displayName: name,
		runs: runsAt ? [] : null,
		runsAt
	});

	it('looks up claimed members, stores them with their earlier runs, and leaves failures for later', async () => {
		db.claimStaleMembers.mockResolvedValue([
			member('thrall'),
			member('jaina', null),
			member('velen')
		]);
		db.countStaleMembers.mockResolvedValue(4);

		const progress = await refreshGuildMembers(key, 3, {
			now,
			readers: { profile: profileReader(), gameData }
		});

		expect(progress).toEqual({ updated: 2, failed: 1, remaining: 4 });
		const [due] = db.claimStaleMembers.mock.calls[0].slice(1);
		expect(due).toEqual(lookupDue('eu', now, MEMBER_FRESH_MS));
		const [stored, storedAt, opts] = lookups.saveCharacterLookups.mock.calls[0];
		expect(stored).toEqual([
			{
				key: { region: 'eu', realm: 'tarren-mill', name: 'thrall' },
				displayName: 'thrall',
				previous: { runs: [], checkedAt },
				profile: { score: 2500, runs: [], name: null, className: null }
			},
			{
				key: { region: 'eu', realm: 'tarren-mill', name: 'jaina' },
				displayName: 'jaina',
				previous: null,
				profile: null
			}
		]);
		expect(storedAt).toBe(now);
		expect(opts).toMatchObject({ seasonStart: null });
	});

	it('skips Battle.net when nothing is due, and counts every claim as failed when the season fails', async () => {
		db.claimStaleMembers.mockResolvedValueOnce([]);
		db.countStaleMembers.mockResolvedValue(0);
		const failing = vi.fn(async () => {
			throw new Error('503');
		});
		expect(
			await refreshGuildMembers(key, 3, { now, readers: { profile: failing, gameData: failing } })
		).toEqual({ updated: 0, failed: 0, remaining: 0 });
		expect(failing).not.toHaveBeenCalled();

		// The claim stays: the members come due again after RETRY_AFTER_MS.
		db.claimStaleMembers.mockResolvedValueOnce([member('thrall'), member('jaina')]);
		db.countStaleMembers.mockResolvedValue(2);
		expect(
			await refreshGuildMembers(key, 3, { now, readers: { profile: failing, gameData: failing } })
		).toEqual({ updated: 0, failed: 2, remaining: 2 });
		expect(lookups.saveCharacterLookups).not.toHaveBeenCalled();

		// No current season reads the same way.
		db.claimStaleMembers.mockResolvedValueOnce([member('thrall')]);
		const noSeason = vi.fn(async () => ({}));
		const profile = vi.fn();
		expect(
			await refreshGuildMembers(key, 3, { now, readers: { profile, gameData: noSeason } })
		).toMatchObject({ updated: 0, failed: 1 });
		expect(profile).not.toHaveBeenCalled();
	});
});

describe('loadGuild retries', () => {
	it('serves the stored copy when Battle.net drops the guild, and waits an hour', async () => {
		db.getGuild.mockResolvedValue(stored(ROSTER_FRESH_MS + 1));
		const loaded = await loadGuild(key, {
			now,
			readers: { profile: profileReader('other'), gameData }
		});
		expect(loaded).toMatchObject({ kind: 'ok', stale: true });
		const [, retryAt] = db.delayRosterFetch.mock.calls[0];
		expect(retryAt.getTime()).toBe(now.getTime() - ROSTER_FRESH_MS + ROSTER_RETRY_MS);
		expect(db.saveGuildRoster).not.toHaveBeenCalled();
	});

	it('still serves the stored copy when putting off the next fetch fails', async () => {
		db.getGuild.mockResolvedValue(stored(ROSTER_FRESH_MS + 1));
		db.delayRosterFetch.mockRejectedValueOnce(new Error('connection lost'));
		const failing = vi.fn(async () => {
			throw new Error('503');
		});
		expect(await loadGuild(key, { now, readers: { profile: failing, gameData } })).toMatchObject({
			kind: 'ok',
			stale: true
		});
	});
});

describe('blizzardReaders', () => {
	it('does not retry a rate-limited lookup, so each costs one request', async () => {
		const fetchMock = vi.fn(async () => new Response('', { status: 429 }));
		vi.stubGlobal('fetch', fetchMock);
		try {
			await expect(blizzardReaders('eu').profile('/profile/wow/x')).rejects.toThrow('429');
			expect(fetchMock).toHaveBeenCalledTimes(1);
		} finally {
			vi.unstubAllGlobals();
		}
	});
});

describe('refreshTrackedGuilds', () => {
	const due = (slug: string, rosterAgeMs: number) => ({
		...stored(rosterAgeMs),
		slug
	});
	const claimed = (n: number) =>
		Array.from({ length: n }, (_, i) => ({
			region: 'eu',
			realm: 'tarren-mill',
			name: `m${i}`,
			displayName: `M${i}`,
			runs: null,
			runsAt: null
		}));

	it('fetches old rosters and looks up members within the request budget', async () => {
		db.guildsDue.mockResolvedValue([
			due('pugs-anonymous', ROSTER_FRESH_MS + 1),
			due('other-guild', 60_000)
		]);
		db.getGuild.mockResolvedValueOnce(stored(ROSTER_FRESH_MS + 1)).mockResolvedValueOnce(stored(0));
		db.claimStaleMembers
			.mockImplementationOnce(async (_k, _s, limit) => claimed(Math.min(limit, 5)))
			.mockImplementationOnce(async (_k, _s, limit) => claimed(limit));
		db.countStaleMembers.mockResolvedValueOnce(0).mockResolvedValueOnce(7);

		const result = await refreshTrackedGuilds('eu', 15, {
			now,
			readers: { profile: profileReader(), gameData }
		});

		// 3 kept for the season and token, 2 for the roster, 5 lookups, then the
		// 5 left for the second guild.
		expect(db.claimStaleMembers.mock.calls.map((c) => c[2])).toEqual([10, 5]);
		const [, memberDue] = db.claimStaleMembers.mock.calls[0];
		expect(memberDue.staleBefore.getTime()).toBe(now.getTime() - JOB_MEMBER_FRESH_MS);
		expect(db.guildsDue.mock.calls[0][1].members).toEqual(memberDue);
		expect(result).toEqual({ guilds: 2, rosters: 1, updated: 10, failed: 0, remaining: true });
	});

	it('goes on to the members when a roster fails, and logs it', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		db.guildsDue.mockResolvedValue([due('pugs-anonymous', ROSTER_FRESH_MS + 1)]);
		db.getGuild.mockResolvedValue(null);
		db.claimStaleMembers.mockResolvedValueOnce(claimed(2));
		db.countStaleMembers.mockResolvedValue(0);
		const failingRoster = vi.fn(async (path: string) => {
			if (path.includes('/data/wow/guild/')) throw new Error('Blizzard 503 for /data/wow/guild');
			return { mythic_rating: { rating: 2500 }, best_runs: [] };
		});
		const result = await refreshTrackedGuilds('eu', 20, {
			now,
			readers: { profile: failingRoster, gameData }
		});
		expect(result).toEqual({ guilds: 1, rosters: 0, updated: 2, failed: 0, remaining: false });
		expect(warn).toHaveBeenCalled();
		warn.mockRestore();
	});

	it('stops when the budget cannot cover the next guild', async () => {
		db.guildsDue.mockResolvedValue([due('pugs-anonymous', ROSTER_FRESH_MS + 1)]);
		const result = await refreshTrackedGuilds('eu', 5, {
			now,
			readers: { profile: profileReader(), gameData }
		});
		expect(result).toEqual({ guilds: 0, rosters: 0, updated: 0, failed: 0, remaining: true });
		expect(db.claimStaleMembers).not.toHaveBeenCalled();
	});
});
