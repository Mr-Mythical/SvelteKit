import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredCharacter } from '$lib/data/myWow/userCharacters';
import type { LookupCandidate, LookupState } from '$lib/db/accountLookups';
import type { ProfileCharacterRow } from '$lib/calculations/publicProfile';

const charactersDb = vi.hoisted(() => ({ getStoredCharacters: vi.fn() }));
const lookupsDb = vi.hoisted(() => ({
	lookupStates: vi.fn(),
	claimLookups: vi.fn(),
	lookupKey: (key: { region: string; realm: string; name: string }) =>
		`${key.region}:${key.realm}:${key.name}`
}));
const profilesDb = vi.hoisted(() => ({
	characterAccountCharacters: vi.fn(),
	hiddenAmong: vi.fn()
}));
const usersDb = vi.hoisted(() => ({ setUserPreference: vi.fn() }));
const saved = vi.hoisted(() => ({ saveCharacterLookups: vi.fn() }));
const db = vi.hoisted(() => ({ connection: 'one' }));

vi.mock('$lib/data/myWow/userCharacters', () => charactersDb);
vi.mock('$lib/db/accountLookups', () => lookupsDb);
vi.mock('$lib/db/publicProfiles', () => profilesDb);
vi.mock('$lib/db/users', () => usersDb);
vi.mock('$lib/db/characterLookups', () => saved);
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => db }));
vi.mock('$lib/db/guilds', () => ({ getGuild: vi.fn() }));
vi.mock('$lib/db/playerCollection', () => ({ knownScores: vi.fn() }));
vi.mock('$lib/db/savedTeams', () => ({ listSavedTeams: vi.fn(), getSavedTeam: vi.fn() }));
vi.mock('$lib/db/discordLinks', () => ({ getLinkByUser: vi.fn() }));
vi.mock('$lib/db/siteSearch', () => ({ searchCharacters: vi.fn(), searchGuilds: vi.fn() }));
vi.mock('$lib/auth/blizzardTokenCache', () => ({ getOrRefreshBlizzardAccessToken: vi.fn() }));
vi.mock('$lib/server/logger', () => ({ logServerError: vi.fn() }));

import {
	PROFILE_FRESH_MS,
	loadCharacterAccount,
	refreshCharacterAccount,
	setProfileVisibility
} from '../publicProfile';
import { MEMBER_FRESH_MS } from '../guildService';
import { clearSeasonCache } from '../seasonProfile';

// A Monday: the EU week started on Wednesday 2 December.
const now = new Date('2026-12-07T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);
const HOUR = 60 * 60_000;
const READ = ago(24 * HOUR);

function row(name: string, overrides: Partial<ProfileCharacterRow> = {}): ProfileCharacterRow {
	return {
		userId: 'u1',
		preferences: {},
		fetchedAt: READ,
		region: 'eu',
		realmSlug: 'tarren-mill',
		characterName: name,
		className: 'Shaman',
		level: 90,
		...overrides
	};
}

function stored(name: string): StoredCharacter {
	return {
		region: 'eu',
		realmSlug: 'tarren-mill',
		realmName: 'Tarren Mill',
		characterName: name,
		level: 90,
		className: 'Shaman',
		raceName: 'Orc',
		faction: 'HORDE',
		guildName: null,
		guildRealm: null,
		guildRegion: null,
		fetchedAt: READ
	};
}

function state(overrides: Partial<LookupState> = {}): LookupState {
	return { score: 2500, className: 'Shaman', checkedAt: now, triedAt: now, ...overrides };
}

const key = (name: string) => `eu:tarren-mill:${name}`;
const character = (name: string) => ({ region: 'eu', realm: 'tarren-mill', name });

/** The account Thrall is on. Without preferences it never chose, which is public. */
function account(preferences: unknown = {}, names = ['Thrall', 'Jaina', 'Secret']) {
	profilesDb.characterAccountCharacters.mockResolvedValue(
		names.map((name) => row(name, { preferences }))
	);
}

function knows(states: Record<string, LookupState>) {
	lookupsDb.lookupStates.mockResolvedValue(new Map(Object.entries(states)));
}

beforeEach(() => {
	vi.clearAllMocks();
	clearSeasonCache();
	account();
	charactersDb.getStoredCharacters.mockResolvedValue([
		stored('Thrall'),
		stored('Jaina'),
		stored('Secret')
	]);
	profilesDb.hiddenAmong.mockResolvedValue(new Set([key('secret')]));
	knows({
		[key('thrall')]: state({ score: 3250.4 }),
		[key('jaina')]: state({ score: 2900, className: 'Mage', checkedAt: ago(2 * HOUR) })
	});
	usersDb.setUserPreference.mockResolvedValue(undefined);
	saved.saveCharacterLookups.mockResolvedValue(undefined);
});

describe('loadCharacterAccount', () => {
	it('gives the gradient of the account and its main to anyone', async () => {
		const found = await loadCharacterAccount(character('thrall'), 'Thrall', { now });
		expect(found).toEqual({
			// Whole scores, highest first.
			scores: [3250, 2900],
			characters: 2,
			main: { name: 'Thrall', className: 'Shaman', href: '/character/eu/tarren-mill/thrall' },
			isMain: true,
			owner: false,
			public: true,
			due: 0
		});
	});

	it('finds the account by the name as Battle.net spells it', async () => {
		await loadCharacterAccount(character('thrall'), 'Thrall', { now });
		expect(profilesDb.characterAccountCharacters).toHaveBeenCalledWith(
			{ region: 'eu', realm: 'tarren-mill', name: 'Thrall' },
			db
		);
	});

	it('names the main on the page of another character', async () => {
		const found = await loadCharacterAccount(character('jaina'), 'Jaina', { now });
		expect(found).toMatchObject({
			scores: [3250, 2900],
			main: { name: 'Thrall', href: '/character/eu/tarren-mill/thrall' },
			isMain: false
		});
	});

	it('takes the main the player picked, unless its page is hidden', async () => {
		account({ mainCharacter: key('jaina') });
		expect(await loadCharacterAccount(character('thrall'), 'Thrall', { now })).toMatchObject({
			main: { name: 'Jaina' },
			isMain: false
		});
		expect(await loadCharacterAccount(character('jaina'), 'Jaina', { now })).toMatchObject({
			isMain: true
		});
		account({ mainCharacter: key('secret') });
		expect(await loadCharacterAccount(character('jaina'), 'Jaina', { now })).toMatchObject({
			main: { name: 'Thrall' }
		});
	});

	it('names no player and no account', async () => {
		const found = await loadCharacterAccount(character('thrall'), 'Thrall', { now });
		expect(JSON.stringify(found)).not.toMatch(/u1|battletag|#\d|secret/i);
	});

	it('reads everything on one connection', async () => {
		await loadCharacterAccount(character('thrall'), 'Thrall', { now });
		expect(profilesDb.characterAccountCharacters.mock.calls[0][1]).toBe(db);
		expect(profilesDb.hiddenAmong.mock.calls[0][1]).toBe(db);
		expect(lookupsDb.lookupStates.mock.calls[0][1]).toBe(db);
	});

	it('is null, after one query, for a character whose player never signed in', async () => {
		profilesDb.characterAccountCharacters.mockResolvedValue([]);
		expect(await loadCharacterAccount(character('nobody'), 'Nobody', { now })).toBeNull();
		expect(profilesDb.hiddenAmong).not.toHaveBeenCalled();
		expect(lookupsDb.lookupStates).not.toHaveBeenCalled();
	});

	it('is null on a hidden page, for its owner too', async () => {
		expect(await loadCharacterAccount(character('secret'), 'Secret', { now })).toBeNull();
		expect(
			await loadCharacterAccount(character('secret'), 'Secret', { now, viewerId: 'u1' })
		).toBeNull();
	});

	it('is public whether the player chose that or never chose', async () => {
		for (const preferences of [{}, null, { publicProfile: true }]) {
			account(preferences);
			expect(
				await loadCharacterAccount(character('thrall'), 'Thrall', { now }),
				JSON.stringify(preferences)
			).toMatchObject({ public: true, owner: false });
		}
	});

	it('is not there for a visitor once its player made the profile private', async () => {
		account({ publicProfile: false });
		expect(await loadCharacterAccount(character('thrall'), 'Thrall', { now })).toBeNull();
		expect(
			await loadCharacterAccount(character('thrall'), 'Thrall', { now, viewerId: 'u2' })
		).toBeNull();
	});

	it('shows a private profile to its owner alone, marked', async () => {
		account({ publicProfile: false });
		expect(
			await loadCharacterAccount(character('thrall'), 'Thrall', { now, viewerId: 'u1' })
		).toMatchObject({ public: false, owner: true, scores: [3250, 2900] });
	});

	it('tells the owner of a public profile apart from a visitor', async () => {
		expect(
			await loadCharacterAccount(character('thrall'), 'Thrall', { now, viewerId: 'u1' })
		).toMatchObject({ public: true, owner: true });
		expect(
			await loadCharacterAccount(character('thrall'), 'Thrall', { now, viewerId: 'u2' })
		).toMatchObject({ public: true, owner: false });
	});

	it('counts a character as due after six hours, like a guild page', async () => {
		expect(PROFILE_FRESH_MS).toBe(MEMBER_FRESH_MS);
		knows({
			[key('thrall')]: state({ checkedAt: ago(PROFILE_FRESH_MS - 60_000) }),
			[key('jaina')]: state({
				checkedAt: ago(PROFILE_FRESH_MS + 60_000),
				triedAt: ago(PROFILE_FRESH_MS + 60_000)
			})
		});
		expect((await loadCharacterAccount(character('thrall'), 'Thrall', { now }))?.due).toBe(1);
	});

	it('counts characters the site never looked up as due, but no hidden one', async () => {
		knows({});
		expect(await loadCharacterAccount(character('thrall'), 'Thrall', { now })).toMatchObject({
			scores: [],
			characters: 2,
			due: 2
		});
	});

	it('gives a character two accounts list to the one that read it last', async () => {
		profilesDb.characterAccountCharacters.mockResolvedValue([
			// An old account still lists Thrall; the newer one has it now.
			row('Thrall', { fetchedAt: ago(30 * 24 * HOUR) }),
			row('Jaina', { fetchedAt: ago(30 * 24 * HOUR) }),
			row('Thrall', { userId: 'u2' }),
			row('Rexxar', { userId: 'u2' })
		]);
		profilesDb.hiddenAmong.mockResolvedValue(new Set());
		knows({
			[key('thrall')]: state({ score: 3250 }),
			[key('jaina')]: state({ score: 2900 }),
			[key('rexxar')]: state({ score: 1800 })
		});
		const found = await loadCharacterAccount(character('thrall'), 'Thrall', {
			now,
			viewerId: 'u1'
		});
		expect(found).toMatchObject({ scores: [3250, 1800], characters: 2, owner: false });
	});
});

describe('refreshCharacterAccount', () => {
	function claimAll() {
		lookupsDb.claimLookups.mockImplementation(async (candidates: LookupCandidate[]) =>
			candidates.map(({ region, realm, name, displayName }) => ({
				region,
				realm,
				name,
				displayName,
				runs: null,
				runsAt: null
			}))
		);
	}

	function readers() {
		const profile = vi.fn(async () => ({ mythic_rating: { rating: 2500 }, best_runs: [] }));
		const gameData = vi.fn(async () => ({ current_season: { id: 17 } }));
		return { profile, gameData };
	}

	it('looks up the characters that are due, never the hidden ones', async () => {
		const before = { [key('thrall')]: state({ score: 3250 }) };
		const after = { ...before, [key('jaina')]: state({ score: 2500 }) };
		lookupsDb.lookupStates
			// The account as the page has it, then what is due, then the account afterwards.
			.mockResolvedValueOnce(new Map(Object.entries(before)))
			.mockResolvedValueOnce(new Map(Object.entries(before)))
			.mockResolvedValueOnce(new Map(Object.entries(after)));
		claimAll();
		const reads = readers();
		const refreshed = await refreshCharacterAccount(character('thrall'), 'Thrall', {
			now,
			readersFor: () => reads
		});
		expect(refreshed).toMatchObject({ updated: 1, failed: 0, remaining: 0 });
		// The answer carries the gradient as it is now.
		expect(refreshed?.account).toMatchObject({ scores: [3250, 2500], due: 0, isMain: true });
		expect(charactersDb.getStoredCharacters.mock.calls[0][0]).toBe('u1');
		const claimed = lookupsDb.claimLookups.mock.calls[0][0] as LookupCandidate[];
		expect(claimed.map((c) => c.name)).toEqual(['jaina']);
		const asked = reads.profile.mock.calls.map((call) => String((call as unknown[])[0]));
		expect(asked.some((path) => path.includes('secret'))).toBe(false);
	});

	it('waits six hours between lookups', async () => {
		knows({
			[key('thrall')]: state({ checkedAt: ago(5 * HOUR), triedAt: ago(5 * HOUR) }),
			[key('jaina')]: state({ checkedAt: ago(7 * HOUR), triedAt: ago(7 * HOUR) })
		});
		claimAll();
		await refreshCharacterAccount(character('thrall'), 'Thrall', {
			now,
			readersFor: () => readers()
		});
		const claimed = lookupsDb.claimLookups.mock.calls[0][0] as LookupCandidate[];
		expect(claimed.map((c) => c.name)).toEqual(['jaina']);
	});

	it('answers with the account as it was when nothing is due', async () => {
		const refreshed = await refreshCharacterAccount(character('jaina'), 'Jaina', { now });
		expect(refreshed).toEqual({
			updated: 0,
			failed: 0,
			remaining: 0,
			account: {
				scores: [3250, 2900],
				characters: 2,
				main: { name: 'Thrall', className: 'Shaman', href: '/character/eu/tarren-mill/thrall' },
				isMain: false,
				owner: false,
				public: true,
				due: 0
			}
		});
		expect(lookupsDb.claimLookups).not.toHaveBeenCalled();
		// Not read a second time.
		expect(profilesDb.characterAccountCharacters).toHaveBeenCalledTimes(1);
	});

	it('does nothing for a visitor of a private profile', async () => {
		account({ publicProfile: false });
		expect(await refreshCharacterAccount(character('thrall'), 'Thrall', { now })).toBeNull();
		expect(
			await refreshCharacterAccount(character('thrall'), 'Thrall', { now, viewerId: 'u2' })
		).toBeNull();
		expect(lookupsDb.claimLookups).not.toHaveBeenCalled();
		expect(charactersDb.getStoredCharacters).not.toHaveBeenCalled();
	});

	it('works for the owner of a private profile', async () => {
		account({ publicProfile: false });
		expect(
			await refreshCharacterAccount(character('thrall'), 'Thrall', { now, viewerId: 'u1' })
		).toMatchObject({ updated: 0, failed: 0, remaining: 0, account: { public: false } });
	});

	it('is null for a hidden page and for a character nobody signed in with', async () => {
		expect(await refreshCharacterAccount(character('secret'), 'Secret', { now })).toBeNull();
		profilesDb.characterAccountCharacters.mockResolvedValue([]);
		expect(await refreshCharacterAccount(character('nobody'), 'Nobody', { now })).toBeNull();
		expect(charactersDb.getStoredCharacters).not.toHaveBeenCalled();
	});
});

describe('setProfileVisibility', () => {
	it('stores the choice, public or private', async () => {
		expect(await setProfileVisibility('u1', true)).toEqual({ public: true });
		expect(usersDb.setUserPreference).toHaveBeenLastCalledWith('u1', 'publicProfile', true);
		expect(await setProfileVisibility('u1', false)).toEqual({ public: false });
		expect(usersDb.setUserPreference).toHaveBeenLastCalledWith('u1', 'publicProfile', false);
	});
});
