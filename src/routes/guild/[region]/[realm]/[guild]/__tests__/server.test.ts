import { beforeEach, describe, expect, it, vi } from 'vitest';

const DB = { connection: 'one' };
const guildsDb = vi.hoisted(() => ({
	GUILD_MIN_LEVEL: 90,
	getGuild: vi.fn(),
	getGuildMemberRows: vi.fn(),
	touchGuild: vi.fn()
}));
const service = vi.hoisted(() => {
	class GuildLoadError extends Error {
		constructor(
			public step: string,
			public code: string
		) {
			super(step);
		}
	}
	return {
		loadGuild: vi.fn(),
		errorCode: () => 'E1',
		GuildLoadError,
		MEMBER_FRESH_MS: 6 * 60 * 60 * 1000,
		RETRY_AFTER_MS: 60 * 60 * 1000
	};
});
const players = vi.hoisted(() => ({ loadGuildPlayers: vi.fn() }));
const badges = vi.hoisted(() => ({ supporterBadges: vi.fn() }));
const logger = vi.hoisted(() => ({ logServerError: vi.fn(), logServerWarn: vi.fn() }));

vi.mock('$lib/server/privateEnv', () => ({ env: {} }));
vi.mock('$lib/db/guilds', () => guildsDb);
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => DB }));
vi.mock('$lib/server/guildService', () => service);
vi.mock('$lib/server/guildPlayers', () => players);
vi.mock('$lib/server/supporterBadges', () => badges);
vi.mock('$lib/server/discord/api', () => ({ discordInstallUrl: () => null }));
vi.mock('$lib/server/logger', () => logger);

import { load } from '../+page.server';

type Event = Parameters<typeof load>[0];

const key = { region: 'eu', realm: 'tarren-mill', slug: 'pugs-anonymous' };
const now = new Date();
/** A player as the page gets them: known by their main character. */
const PLAYER = { main: { key: 'eu:tarren-mill:thrall', name: 'Thrall' }, you: false };

function member(name: string, displayName: string, level = 90) {
	return {
		realm: 'tarren-mill',
		name,
		displayName,
		className: 'Mage',
		specName: 'Fire',
		level,
		rank: 3,
		score: 3000,
		runs: [],
		lookedUpAt: now,
		attemptedAt: now,
		week: null
	};
}

const BROWSER =
	'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
const CRAWLER = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';

function call(session: unknown = null, userAgent: string | null = BROWSER) {
	const url = new URL('https://mrmythical.com/guild/eu/tarren-mill/pugs-anonymous');
	return load({
		params: { region: 'eu', realm: 'tarren-mill', guild: 'pugs-anonymous' },
		url,
		request: new Request(url, { headers: userAgent ? { 'user-agent': userAgent } : {} }),
		depends: vi.fn(),
		platform: undefined,
		parent: async () => ({ session })
	} as unknown as Event) as Promise<Record<string, unknown>>;
}

/** The stored guild: roster read an hour ago, last opened two hours ago. */
const storedRow = (changes: Record<string, unknown> = {}) => ({
	name: 'Pugs Anonymous',
	realmName: 'Tarren Mill',
	faction: 'HORDE',
	firstSeenAt: now,
	rosterAt: new Date(now.getTime() - 60 * 60 * 1000),
	lastViewedAt: new Date(now.getTime() - 2 * 60 * 60 * 1000),
	...changes
});

beforeEach(() => {
	vi.clearAllMocks();
	service.loadGuild.mockResolvedValue({ kind: 'ok', stale: false, guild: storedRow() });
	guildsDb.getGuild.mockResolvedValue(storedRow());
	guildsDb.touchGuild.mockResolvedValue(undefined);
	guildsDb.getGuildMemberRows.mockResolvedValue([
		member('thrall', 'Thrall'),
		member('ünï', 'Ünï'),
		member('lowbie', 'Lowbie', 40)
	]);
	badges.supporterBadges.mockResolvedValue([]);
	players.loadGuildPlayers.mockResolvedValue({ players: [PLAYER], viewerPrivate: false });
});

describe('the guild page, loading its players', () => {
	it('asks for the players of the members it lists, on the page’s one connection', async () => {
		const data = await call();
		expect(data.players).toEqual([PLAYER]);
		expect(data.viewerPrivate).toBe(false);

		const [guild, roster, opts] = players.loadGuildPlayers.mock.calls[0];
		expect(guild).toEqual(key);
		expect([...roster].sort()).toEqual([
			'eu:tarren-mill:lowbie',
			'eu:tarren-mill:thrall',
			'eu:tarren-mill:ünï'
		]);
		expect(opts.db).toBe(DB);
		expect(opts.viewerId).toBeNull();

		// The guild, its members and the view mark all go over that connection too.
		expect(service.loadGuild).toHaveBeenCalledWith(key, { db: DB, now: expect.any(Date) });
		expect(guildsDb.getGuildMemberRows.mock.calls[0][2]).toBe(DB);
		expect(guildsDb.touchGuild.mock.calls[0][2]).toBe(DB);
	});

	it('reads the members once, while the guild is read', async () => {
		let membersAsked = false;
		service.loadGuild.mockImplementationOnce(async () => {
			membersAsked = guildsDb.getGuildMemberRows.mock.calls.length > 0;
			return service.loadGuild();
		});
		await call();
		expect(membersAsked).toBe(true);
		expect(guildsDb.getGuildMemberRows).toHaveBeenCalledTimes(1);
	});

	it('reads the members again when the roster was fetched for this request', async () => {
		const fetched = (await service.loadGuild()) as { guild: Record<string, unknown> };
		service.loadGuild.mockImplementationOnce(async (_key: unknown, opts: { now: Date }) => ({
			...fetched,
			guild: { ...fetched.guild, rosterAt: opts.now }
		}));
		guildsDb.getGuildMemberRows
			.mockResolvedValueOnce([member('gone', 'Gone')])
			.mockResolvedValueOnce([member('thrall', 'Thrall')]);
		await call();
		expect(guildsDb.getGuildMemberRows).toHaveBeenCalledTimes(2);
		const roster = players.loadGuildPlayers.mock.calls[0][1];
		expect([...roster]).toEqual(['eu:tarren-mill:thrall']);
	});

	it('answers 503 with an error code when the members cannot be read', async () => {
		guildsDb.getGuildMemberRows.mockRejectedValueOnce(new Error('down'));
		await expect(call()).rejects.toMatchObject({
			status: 503,
			body: { message: expect.stringContaining('(error E1)') }
		});
		expect(logger.logServerError).toHaveBeenCalledWith(
			'guild',
			'members read failed',
			expect.any(Error)
		);
	});

	it('answers 503 too when the members fail on the read after a roster fetch', async () => {
		service.loadGuild.mockImplementationOnce(async (_key: unknown, opts: { now: Date }) => ({
			kind: 'ok',
			stale: false,
			guild: storedRow({ rosterAt: opts.now })
		}));
		guildsDb.getGuildMemberRows
			.mockResolvedValueOnce([member('thrall', 'Thrall')])
			.mockRejectedValueOnce(new Error('down'));
		await expect(call()).rejects.toMatchObject({ status: 503 });
	});

	it('says who is looking, so their own row can be marked', async () => {
		await call({ user: { id: 'u1' } });
		expect(players.loadGuildPlayers.mock.calls[0][2].viewerId).toBe('u1');
	});

	it('shows the guild without players when they cannot be read', async () => {
		players.loadGuildPlayers.mockRejectedValue(new Error('database down'));
		const data = await call();
		expect(data.players).toEqual([]);
		expect(data.viewerPrivate).toBe(false);
		expect((data.view as { leaderboard: unknown[] }).leaderboard).toHaveLength(2);
		expect(logger.logServerError).toHaveBeenCalledWith(
			'guild',
			'players lookup failed',
			expect.any(Error)
		);
	});
});

describe('the guild page, for a member who keeps their profile private', () => {
	it('passes on that they are in the guild and not listed', async () => {
		players.loadGuildPlayers.mockResolvedValue({ players: [PLAYER], viewerPrivate: true });
		const data = await call({ user: { id: 'u1' } });
		expect(data.viewerPrivate).toBe(true);
		expect(data.players).toEqual([PLAYER]);
	});

	it('asks nothing more about the viewer than the players lookup does', async () => {
		await call({ user: { id: 'u1' } });
		// One lookup tells both who is listed and whether the viewer is left out.
		expect(players.loadGuildPlayers).toHaveBeenCalledTimes(1);
	});
});

describe('the guild page, counting a view', () => {
	const viewedAgo = (ms: number) =>
		service.loadGuild.mockResolvedValue({
			kind: 'ok',
			stale: false,
			guild: {
				name: 'Pugs Anonymous',
				realmName: 'Tarren Mill',
				faction: 'HORDE',
				firstSeenAt: now,
				rosterAt: new Date(now.getTime() - 60 * 60 * 1000),
				lastViewedAt: new Date(Date.now() - ms)
			}
		});

	it('records a person’s view, which keeps the guild in the scheduled refresh', async () => {
		await call();
		expect(guildsDb.touchGuild).toHaveBeenCalledTimes(1);
		expect(guildsDb.touchGuild.mock.calls[0][0]).toEqual(key);
	});

	it('records one view an hour at most', async () => {
		viewedAgo(10 * 60 * 1000);
		await call();
		expect(guildsDb.touchGuild).not.toHaveBeenCalled();
	});

	it('does not count a crawler, or a request that does not say what sent it', async () => {
		const data = await call(null, CRAWLER);
		await call(null, null);
		expect(guildsDb.touchGuild).not.toHaveBeenCalled();
		// The crawler still gets the whole page.
		expect((data.view as { leaderboard: unknown[] }).leaderboard).toHaveLength(2);
		expect(data.players).toEqual([PLAYER]);
	});

	it('shows the page when the view cannot be recorded', async () => {
		guildsDb.touchGuild.mockRejectedValueOnce(new Error('lock timeout'));
		const data = await call();
		expect((data.view as { leaderboard: unknown[] }).leaderboard).toHaveLength(2);
		expect(logger.logServerWarn).toHaveBeenCalledWith('guild', 'view mark failed', 'E1');
	});
});

describe('the guild page, for a crawler', () => {
	it('serves the stored guild however old, without asking Battle.net', async () => {
		guildsDb.getGuild.mockResolvedValue(
			storedRow({ rosterAt: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) })
		);
		const data = await call(null, CRAWLER);
		expect(service.loadGuild).not.toHaveBeenCalled();
		expect(guildsDb.getGuild).toHaveBeenCalledWith(key, DB);
		// It was not asked, so the page does not say Battle.net failed to answer.
		expect(data.stale).toBe(false);
		expect((data.view as { leaderboard: unknown[] }).leaderboard).toHaveLength(2);
	});

	it('answers 404 for a guild that is not stored', async () => {
		guildsDb.getGuild.mockResolvedValue(null);
		await expect(call(null, CRAWLER)).rejects.toMatchObject({ status: 404 });
		expect(service.loadGuild).not.toHaveBeenCalled();
	});

	it('treats a request that does not say what sent it the same way', async () => {
		await call(null, null);
		expect(service.loadGuild).not.toHaveBeenCalled();
		expect(guildsDb.getGuild).toHaveBeenCalledTimes(1);
	});

	it('answers 500 with an error code when the stored guild cannot be read', async () => {
		guildsDb.getGuild.mockRejectedValue(new Error('down'));
		await expect(call(null, CRAWLER)).rejects.toMatchObject({
			status: 500,
			body: { message: expect.stringContaining('(error E1)') }
		});
	});
});
