import { beforeEach, describe, expect, it, vi } from 'vitest';

const DB = { connection: 'one' };
const guildsDb = vi.hoisted(() => ({
	GUILD_MIN_LEVEL: 90,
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
const profiles = vi.hoisted(() => ({ ownProfile: vi.fn() }));
const characters = vi.hoisted(() => ({ getStoredCharacters: vi.fn() }));
const badges = vi.hoisted(() => ({ supporterBadges: vi.fn() }));
const logger = vi.hoisted(() => ({ logServerError: vi.fn() }));

vi.mock('$env/dynamic/private', () => ({ env: {} }));
vi.mock('$lib/db/guilds', () => guildsDb);
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => DB }));
vi.mock('$lib/server/guildService', () => service);
vi.mock('$lib/server/guildPlayers', () => players);
vi.mock('$lib/server/publicProfile', () => profiles);
vi.mock('$lib/data/myWow/userCharacters', () => characters);
vi.mock('$lib/server/supporterBadges', () => badges);
vi.mock('$lib/server/discord/api', () => ({ discordInstallUrl: () => null }));
vi.mock('$lib/server/logger', () => logger);

import { load } from '../+page.server';

type Event = Parameters<typeof load>[0];

const key = { region: 'eu', realm: 'tarren-mill', slug: 'pugs-anonymous' };
const now = new Date();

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

function call(session: unknown = null) {
	const url = new URL('https://mrmythical.com/guild/eu/tarren-mill/pugs-anonymous');
	return load({
		params: { region: 'eu', realm: 'tarren-mill', guild: 'pugs-anonymous' },
		url,
		depends: vi.fn(),
		platform: undefined,
		parent: async () => ({ session })
	} as unknown as Event) as Promise<Record<string, unknown>>;
}

beforeEach(() => {
	vi.clearAllMocks();
	service.loadGuild.mockResolvedValue({
		kind: 'ok',
		stale: false,
		guild: {
			name: 'Pugs Anonymous',
			realmName: 'Tarren Mill',
			faction: 'HORDE',
			firstSeenAt: now,
			lastViewedAt: new Date(now.getTime() - 2 * 60 * 60 * 1000)
		}
	});
	guildsDb.getGuildMemberRows.mockResolvedValue([
		member('thrall', 'Thrall'),
		member('ünï', 'Ünï'),
		member('lowbie', 'Lowbie', 40)
	]);
	badges.supporterBadges.mockResolvedValue([]);
	players.loadGuildPlayers.mockResolvedValue([{ battletag: 'Thrall#1234', you: false }]);
	profiles.ownProfile.mockResolvedValue({ path: '/profile/Viewer-9999', public: true });
	characters.getStoredCharacters.mockResolvedValue([]);
});

describe('the guild page, loading its players', () => {
	it('asks for the players of the members it lists, on the page’s one connection', async () => {
		const data = await call();
		expect(data.players).toEqual([{ battletag: 'Thrall#1234', you: false }]);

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
		expect(service.loadGuild).toHaveBeenCalledWith(key, { db: DB });
		expect(guildsDb.getGuildMemberRows.mock.calls[0][2]).toBe(DB);
		expect(guildsDb.touchGuild.mock.calls[0][2]).toBe(DB);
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
	const viewer = { user: { id: 'u1' } };
	const mine = (name: string, realmSlug = 'tarren-mill') => ({
		region: 'eu',
		realmSlug,
		characterName: name
	});

	function privateProfile() {
		profiles.ownProfile.mockResolvedValue({ path: '/profile/Viewer-9999', public: false });
	}

	it('says so when one of their characters is on the roster', async () => {
		privateProfile();
		// Battle.net's spelling on the account, lowercase on the roster.
		characters.getStoredCharacters.mockResolvedValue([mine('Jaina', 'draenor'), mine('Ünï')]);
		const data = await call(viewer);
		expect(data.viewerPrivate).toBe(true);
		expect(profiles.ownProfile).toHaveBeenCalledWith('u1', DB);
		expect(characters.getStoredCharacters).toHaveBeenCalledWith('u1', DB);
	});

	it('says nothing on the page of a guild they are not in', async () => {
		privateProfile();
		characters.getStoredCharacters.mockResolvedValue([
			mine('Jaina', 'draenor'),
			mine('Thrall', 'draenor')
		]);
		expect((await call(viewer)).viewerPrivate).toBe(false);
	});

	it('reads no characters for a viewer whose profile is public', async () => {
		characters.getStoredCharacters.mockResolvedValue([mine('Thrall')]);
		expect((await call(viewer)).viewerPrivate).toBe(false);
		expect(characters.getStoredCharacters).not.toHaveBeenCalled();
	});

	it('looks nothing up for a visitor, or for a viewer who is listed', async () => {
		privateProfile();
		expect((await call()).viewerPrivate).toBe(false);
		players.loadGuildPlayers.mockResolvedValue([{ battletag: 'Viewer#9999', you: true }]);
		expect((await call(viewer)).viewerPrivate).toBe(false);
		expect(profiles.ownProfile).not.toHaveBeenCalled();
	});

	it('keeps the players when the viewer’s own setting cannot be read', async () => {
		profiles.ownProfile.mockRejectedValue(new Error('database down'));
		const data = await call(viewer);
		expect(data.players).toEqual([{ battletag: 'Thrall#1234', you: false }]);
		expect(data.viewerPrivate).toBe(false);
		expect(logger.logServerError).toHaveBeenCalled();
	});
});
