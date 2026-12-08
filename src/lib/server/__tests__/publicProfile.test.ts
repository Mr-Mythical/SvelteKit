import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredCharacter } from '$lib/data/myWow/userCharacters';
import type { LookupCandidate, LookupState } from '$lib/db/accountLookups';

const charactersDb = vi.hoisted(() => ({ getStoredCharacters: vi.fn() }));
const lookupsDb = vi.hoisted(() => ({
	lookupStates: vi.fn(),
	claimLookups: vi.fn(),
	lookupKey: (key: { region: string; realm: string; name: string }) =>
		`${key.region}:${key.realm}:${key.name}`
}));
const profilesDb = vi.hoisted(() => ({
	findProfileByBattletag: vi.fn(),
	getProfileOwner: vi.fn(),
	hiddenAmong: vi.fn()
}));
const usersDb = vi.hoisted(() => ({ setUserPreference: vi.fn() }));
const badges = vi.hoisted(() => ({ supporterBadges: vi.fn() }));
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
vi.mock('$lib/server/supporterBadges', () => badges);
vi.mock('$lib/server/logger', () => ({ logServerError: vi.fn() }));

import {
	PROFILE_FRESH_MS,
	loadPublicProfile,
	ownProfile,
	refreshProfileScores,
	setProfileVisibility
} from '../publicProfile';
import { MEMBER_FRESH_MS } from '../guildService';
import { clearSeasonCache } from '../seasonProfile';

// A Monday: the EU week started on Wednesday 2 December.
const now = new Date('2026-12-07T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);
const HOUR = 60 * 60_000;

function stored(name: string, overrides: Partial<StoredCharacter> = {}): StoredCharacter {
	return {
		region: 'eu',
		realmSlug: 'tarren-mill',
		realmName: 'Tarren Mill',
		characterName: name,
		level: 90,
		className: 'Shaman',
		raceName: 'Orc',
		faction: 'HORDE',
		guildName: 'Pugs Anonymous',
		guildRealm: 'tarren-mill',
		guildRegion: null,
		fetchedAt: new Date(0),
		...overrides
	};
}

function state(overrides: Partial<LookupState> = {}): LookupState {
	return { score: 2500, className: 'Shaman', checkedAt: now, triedAt: now, ...overrides };
}

const key = (name: string) => `eu:tarren-mill:${name}`;

/** The account behind Thrall#1234. Without preferences it never chose, which is public. */
function account(preferences: unknown = {}) {
	profilesDb.findProfileByBattletag.mockResolvedValue({
		userId: 'u1',
		battletag: 'Thrall#1234',
		preferences
	});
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
		stored('Jaina', { className: 'Mage', guildName: 'Kirin Tor', guildRealm: 'draenor' }),
		stored('Secret', { guildName: 'Hidden Guild', guildRealm: 'draenor' })
	]);
	profilesDb.hiddenAmong.mockResolvedValue(new Set([key('secret')]));
	knows({
		[key('thrall')]: state({ score: 3250 }),
		[key('jaina')]: state({ score: 2900, checkedAt: ago(2 * HOUR) })
	});
	badges.supporterBadges.mockResolvedValue([]);
	usersDb.setUserPreference.mockResolvedValue(undefined);
	saved.saveCharacterLookups.mockResolvedValue(undefined);
});

describe('loadPublicProfile', () => {
	it('shows a public profile to anyone', async () => {
		const profile = await loadPublicProfile('thrall#1234', null, { now });
		expect(profilesDb.findProfileByBattletag).toHaveBeenCalledWith('thrall#1234', db);
		expect(profile).toMatchObject({
			// Battle.net's spelling, whatever the link had.
			battletag: 'Thrall#1234',
			path: '/profile/Thrall-1234',
			public: true,
			owner: false,
			hiddenCount: 0,
			main: null,
			supporter: false,
			due: 0,
			checkedAt: ago(2 * HOUR)
		});
		expect(profile?.characters.map((c) => [c.name, c.score, c.checked])).toEqual([
			['Thrall', 3250, true],
			['Jaina', 2900, true]
		]);
	});

	it('reads everything on one connection', async () => {
		await loadPublicProfile('Thrall#1234', null, { now });
		expect(charactersDb.getStoredCharacters).toHaveBeenCalledWith('u1', db);
		expect(profilesDb.hiddenAmong.mock.calls[0][1]).toBe(db);
		expect(lookupsDb.lookupStates.mock.calls[0][1]).toBe(db);
	});

	it('leaves hidden characters out of the list, the scores and the guilds', async () => {
		const profile = await loadPublicProfile('Thrall#1234', null, { now });
		expect(profile?.characters.map((c) => c.name)).not.toContain('Secret');
		expect(profile?.guilds.map((g) => g.name)).toEqual(['Kirin Tor', 'Pugs Anonymous']);
		// The site does not even ask what it knows about a hidden character.
		expect(lookupsDb.lookupStates.mock.calls[0][0]).toEqual([
			{ region: 'eu', realm: 'tarren-mill', name: 'thrall' },
			{ region: 'eu', realm: 'tarren-mill', name: 'jaina' }
		]);
		expect(badges.supporterBadges.mock.calls[0][0]).toEqual([key('thrall'), key('jaina')]);
	});

	it('is public whether the player chose that or never chose', async () => {
		for (const preferences of [
			{},
			null,
			{ publicProfile: true },
			{ mainCharacter: key('jaina') }
		]) {
			account(preferences);
			const profile = await loadPublicProfile('Thrall#1234', null, { now });
			expect(profile, JSON.stringify(preferences)).toMatchObject({ public: true, owner: false });
		}
	});

	it('is not there for a visitor once its player made it private', async () => {
		account({ publicProfile: false });
		expect(await loadPublicProfile('Thrall#1234', null, { now })).toBeNull();
		expect(await loadPublicProfile('Thrall#1234', 'u2', { now })).toBeNull();
		// Nothing of the account is read for someone who may not see it.
		expect(charactersDb.getStoredCharacters).not.toHaveBeenCalled();
	});

	it('shows a private profile to its owner, with how many characters are hidden', async () => {
		account({ publicProfile: false });
		const profile = await loadPublicProfile('Thrall#1234', 'u1', { now });
		expect(profile).toMatchObject({ public: false, owner: true, hiddenCount: 1 });
		expect(profile?.characters.map((c) => c.name)).toEqual(['Thrall', 'Jaina']);
	});

	it('tells the owner of a public profile apart from a visitor', async () => {
		expect(await loadPublicProfile('Thrall#1234', 'u1', { now })).toMatchObject({
			public: true,
			owner: true,
			hiddenCount: 1
		});
		expect(await loadPublicProfile('Thrall#1234', 'u2', { now })).toMatchObject({
			owner: false,
			hiddenCount: 0
		});
	});

	it('is null for a BattleTag nobody signed in with', async () => {
		profilesDb.findProfileByBattletag.mockResolvedValue(null);
		expect(await loadPublicProfile('Nobody#0000', 'u1', { now })).toBeNull();
	});

	it('is null when the stored name is not a BattleTag', async () => {
		profilesDb.findProfileByBattletag.mockResolvedValue({
			userId: 'u1',
			battletag: 'Unknown',
			preferences: { publicProfile: true }
		});
		expect(await loadPublicProfile('Unknown', 'u1', { now })).toBeNull();
	});

	it('names the main the player picked, unless its page is hidden', async () => {
		account({ mainCharacter: key('jaina') });
		expect((await loadPublicProfile('Thrall#1234', null, { now }))?.main).toBe(
			'/character/eu/tarren-mill/jaina'
		);
		account({ mainCharacter: key('secret') });
		expect((await loadPublicProfile('Thrall#1234', null, { now }))?.main).toBeNull();
	});

	it('shows the supporter badge when one of the shown characters has it', async () => {
		badges.supporterBadges.mockResolvedValue([key('jaina')]);
		expect((await loadPublicProfile('Thrall#1234', null, { now }))?.supporter).toBe(true);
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
		expect((await loadPublicProfile('Thrall#1234', null, { now }))?.due).toBe(1);
	});

	it('counts characters the site never looked up as due', async () => {
		knows({});
		const profile = await loadPublicProfile('Thrall#1234', null, { now });
		expect(profile).toMatchObject({ due: 2, checkedAt: null });
		expect(profile?.characters.every((c) => c.score === null && !c.checked)).toBe(true);
	});
});

describe('ownProfile and setProfileVisibility', () => {
	it('gives the address of the account, public or not', async () => {
		profilesDb.getProfileOwner.mockResolvedValue({
			userId: 'u1',
			battletag: 'Thrall#1234',
			preferences: {}
		});
		expect(await ownProfile('u1')).toEqual({ path: '/profile/Thrall-1234', public: true });
		profilesDb.getProfileOwner.mockResolvedValue({
			userId: 'u1',
			battletag: 'Thrall#1234',
			preferences: { publicProfile: false }
		});
		expect(await ownProfile('u1')).toEqual({ path: '/profile/Thrall-1234', public: false });
	});

	it('stores the choice, public or private', async () => {
		profilesDb.getProfileOwner.mockResolvedValue({
			userId: 'u1',
			battletag: 'Thrall#1234',
			preferences: {}
		});
		expect(await setProfileVisibility('u1', true)).toEqual({
			path: '/profile/Thrall-1234',
			public: true
		});
		expect(usersDb.setUserPreference).toHaveBeenLastCalledWith('u1', 'publicProfile', true);
		expect(await setProfileVisibility('u1', false)).toEqual({
			path: '/profile/Thrall-1234',
			public: false
		});
		expect(usersDb.setUserPreference).toHaveBeenLastCalledWith('u1', 'publicProfile', false);
	});

	it('changes nothing for an account without a BattleTag', async () => {
		profilesDb.getProfileOwner.mockResolvedValue(null);
		expect(await setProfileVisibility('u1', true)).toBeNull();
		expect(usersDb.setUserPreference).not.toHaveBeenCalled();
	});
});

describe('refreshProfileScores', () => {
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
		knows({ [key('thrall')]: state() });
		claimAll();
		const reads = readers();
		const progress = await refreshProfileScores('Thrall#1234', null, {
			now,
			readersFor: () => reads
		});
		expect(progress).toEqual({ updated: 1, failed: 0, remaining: 0 });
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
		await refreshProfileScores('Thrall#1234', null, { now, readersFor: () => readers() });
		const claimed = lookupsDb.claimLookups.mock.calls[0][0] as LookupCandidate[];
		expect(claimed.map((c) => c.name)).toEqual(['jaina']);
	});

	it('does nothing for a visitor of a private profile', async () => {
		account({ publicProfile: false });
		expect(await refreshProfileScores('Thrall#1234', null, { now })).toBeNull();
		expect(await refreshProfileScores('Thrall#1234', 'u2', { now })).toBeNull();
		expect(lookupsDb.claimLookups).not.toHaveBeenCalled();
		expect(charactersDb.getStoredCharacters).not.toHaveBeenCalled();
	});

	it('works for the owner of a private profile', async () => {
		account({ publicProfile: false });
		knows({ [key('thrall')]: state(), [key('jaina')]: state() });
		expect(await refreshProfileScores('Thrall#1234', 'u1', { now })).toEqual({
			updated: 0,
			failed: 0,
			remaining: 0
		});
	});

	it('is null for an unknown BattleTag', async () => {
		profilesDb.findProfileByBattletag.mockResolvedValue(null);
		expect(await refreshProfileScores('Nobody#0000', null, { now })).toBeNull();
	});
});
