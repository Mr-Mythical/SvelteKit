import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredCharacter } from '$lib/data/myWow/userCharacters';
import type { KnownScore } from '$lib/db/playerCollection';
import type { SavedTeam } from '$lib/calculations/savedTeam';

const charactersDb = vi.hoisted(() => ({ getStoredCharacters: vi.fn() }));
const scoresDb = vi.hoisted(() => ({ knownScores: vi.fn() }));
const teamsDb = vi.hoisted(() => ({ listSavedTeams: vi.fn(), getSavedTeam: vi.fn() }));
const discordDb = vi.hoisted(() => ({ getLinkByUser: vi.fn() }));
const profilesDb = vi.hoisted(() => ({ getPreferences: vi.fn(), hiddenAmong: vi.fn() }));
const db = vi.hoisted(() => ({ connection: 'one' }));

vi.mock('$lib/data/myWow/userCharacters', () => charactersDb);
vi.mock('$lib/db/playerCollection', () => scoresDb);
vi.mock('$lib/db/savedTeams', () => teamsDb);
vi.mock('$lib/db/discordLinks', () => discordDb);
vi.mock('$lib/db/publicProfiles', () => profilesDb);
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => db }));
vi.mock('$lib/db/siteSearch', () => ({ searchCharacters: vi.fn(), searchGuilds: vi.fn() }));
vi.mock('$lib/db/guilds', () => ({ getGuild: vi.fn() }));
vi.mock('$lib/server/logger', () => ({ logServerError: vi.fn() }));

import { accountCharacters, guildsOf, loadAccountSummary, loadOwnProfile } from '../account';

function stored(overrides: Partial<StoredCharacter>): StoredCharacter {
	return {
		region: 'eu',
		realmSlug: 'tarren-mill',
		realmName: 'Tarren Mill',
		characterName: 'Thrall',
		level: 90,
		className: 'Shaman',
		raceName: 'Orc',
		faction: 'HORDE',
		guildName: null,
		guildRealm: null,
		guildRegion: null,
		fetchedAt: new Date(0),
		...overrides
	};
}

const thrall = stored({ guildName: 'Pugs Anonymous', guildRealm: 'tarren-mill' });
const jaina = stored({
	characterName: 'Jaina',
	className: 'Mage',
	guildName: 'Pugs Anonymous',
	guildRealm: 'tarren-mill'
});
const velen = stored({
	realmSlug: 'draenor',
	realmName: 'Draenor',
	characterName: 'Velen',
	className: 'Priest',
	level: 80,
	guildName: 'Naaru',
	guildRealm: 'draenor'
});
const alt = stored({
	realmSlug: 'draenor',
	realmName: 'Draenor',
	characterName: 'Lowalt',
	className: null,
	level: 12
});

const scores = new Map<string, KnownScore>([
	['eu:tarren-mill:thrall', { score: 2875.4, className: 'Shaman' }],
	['eu:tarren-mill:jaina', { score: 3102, className: 'Mage' }],
	['eu:draenor:lowalt', { score: 0, className: 'Rogue' }]
]);

describe('accountCharacters', () => {
	it('puts the highest score first, then the highest level', () => {
		const names = accountCharacters([alt, velen, thrall, jaina], scores).map((c) => c.name);
		expect(names).toEqual(['Jaina', 'Thrall', 'Velen', 'Lowalt']);
	});

	it('links each character and treats a zero score as none', () => {
		const [lowalt] = accountCharacters([alt], scores);
		expect(lowalt).toMatchObject({
			href: '/character/eu/draenor/lowalt',
			realm: 'draenor',
			realmName: 'Draenor',
			score: null,
			// The roster had no class, so the known one fills in.
			className: 'Rogue'
		});
	});
});

describe('guildsOf', () => {
	it('counts characters per guild, the guild with most of them first', () => {
		expect(guildsOf([velen, thrall, alt, jaina])).toEqual([
			{
				name: 'Pugs Anonymous',
				region: 'eu',
				realmName: 'Tarren Mill',
				href: '/guild/eu/tarren-mill/pugs-anonymous',
				characters: 2
			},
			{
				name: 'Naaru',
				region: 'eu',
				realmName: 'Draenor',
				href: '/guild/eu/draenor/naaru',
				characters: 1
			}
		]);
	});

	it('names a guild on another realm from the realm list', () => {
		const away = stored({ guildName: 'Raid Night', guildRealm: 'draenor' });
		expect(guildsOf([away])[0]).toMatchObject({
			realmName: 'Draenor',
			href: '/guild/eu/draenor/raid-night'
		});
	});
});

describe('loadAccountSummary', () => {
	const team: SavedTeam = {
		code: 'msvsbb',
		userId: 'u1',
		name: 'Tuesday crew',
		members: ['eu:tarren-mill:thrall'],
		level: null,
		createdAt: new Date(0),
		updatedAt: new Date(0)
	};

	beforeEach(() => {
		vi.clearAllMocks();
		charactersDb.getStoredCharacters.mockResolvedValue([thrall, jaina]);
		teamsDb.listSavedTeams.mockResolvedValue([team]);
		discordDb.getLinkByUser.mockResolvedValue({ discordUserId: 'd1' });
		profilesDb.getPreferences.mockResolvedValue({});
		profilesDb.hiddenAmong.mockResolvedValue(new Set());
		scoresDb.knownScores.mockResolvedValue(scores);
	});

	it('returns characters, teams, guilds and the Discord link', async () => {
		const summary = await loadAccountSummary('u1');
		expect(summary.characters.map((c) => c.name)).toEqual(['Jaina', 'Thrall']);
		expect(summary.teams).toEqual([
			{
				code: 'msvsbb',
				name: 'Tuesday crew',
				members: ['eu:tarren-mill:thrall'],
				level: null,
				path: '/t/msvsbb'
			}
		]);
		expect(summary.guilds.map((g) => g.name)).toEqual(['Pugs Anonymous']);
		expect(summary.discordLinked).toBe(true);
		const keys = [
			{ region: 'eu', realm: 'tarren-mill', name: 'thrall' },
			{ region: 'eu', realm: 'tarren-mill', name: 'jaina' }
		];
		// Scores and hidden pages are read on one connection.
		expect(scoresDb.knownScores).toHaveBeenCalledWith(keys, db);
		expect(profilesDb.hiddenAmong).toHaveBeenCalledWith(keys, db);
	});

	it('gives the main that stands for the account and whether it is public', async () => {
		expect((await loadAccountSummary('u1')).profile).toEqual({
			public: true,
			picked: null,
			// The highest score, until the player picks one.
			main: {
				key: 'eu:tarren-mill:jaina',
				name: 'Jaina',
				className: 'Mage',
				href: '/character/eu/tarren-mill/jaina',
				score: 3102
			}
		});
		expect(profilesDb.getPreferences).toHaveBeenCalledWith('u1');

		profilesDb.getPreferences.mockResolvedValue({
			publicProfile: false,
			mainCharacter: 'eu:tarren-mill:thrall'
		});
		expect((await loadAccountSummary('u1')).profile).toMatchObject({
			public: false,
			picked: 'eu:tarren-mill:thrall',
			main: { name: 'Thrall', score: 2875 }
		});
	});

	it('is public for an account that has no profile row yet', async () => {
		profilesDb.getPreferences.mockResolvedValue(null);
		expect((await loadAccountSummary('u1')).profile).toMatchObject({
			public: true,
			picked: null,
			main: { name: 'Jaina' }
		});
	});

	it('lets another character stand in for a picked main whose page is hidden', async () => {
		profilesDb.getPreferences.mockResolvedValue({ mainCharacter: 'eu:tarren-mill:jaina' });
		profilesDb.hiddenAmong.mockResolvedValue(new Set(['eu:tarren-mill:jaina']));
		expect((await loadAccountSummary('u1')).profile).toMatchObject({
			picked: 'eu:tarren-mill:jaina',
			main: { name: 'Thrall' }
		});
		// The account's own list still has the hidden character.
		expect((await loadAccountSummary('u1')).characters.map((c) => c.name)).toEqual([
			'Jaina',
			'Thrall'
		]);
	});

	it('has no main for an account without characters', async () => {
		charactersDb.getStoredCharacters.mockResolvedValue([]);
		expect((await loadAccountSummary('u1')).profile).toEqual({
			public: true,
			picked: null,
			main: null
		});
	});

	it('still loads when scores, the Discord link and the profile fail', async () => {
		scoresDb.knownScores.mockRejectedValue(new Error('db down'));
		discordDb.getLinkByUser.mockRejectedValue(new Error('db down'));
		profilesDb.getPreferences.mockRejectedValue(new Error('db down'));
		const summary = await loadAccountSummary('u1');
		expect(summary.characters.every((c) => c.score === null)).toBe(true);
		expect(summary.discordLinked).toBe(false);
		expect(summary.profile).toBeNull();
	});

	it('says nothing about the profile when it cannot tell which pages are hidden', async () => {
		profilesDb.hiddenAmong.mockRejectedValue(new Error('db down'));
		const summary = await loadAccountSummary('u1');
		// Naming a hidden character as the public main would be wrong.
		expect(summary.profile).toBeNull();
		expect(summary.characters.map((c) => c.name)).toEqual(['Jaina', 'Thrall']);
	});

	it('still gives the main when only the scores failed', async () => {
		scoresDb.knownScores.mockRejectedValue(new Error('db down'));
		const summary = await loadAccountSummary('u1');
		expect(summary.profile).toMatchObject({ public: true, main: { score: null } });
	});

	it('fails when the characters cannot load', async () => {
		charactersDb.getStoredCharacters.mockRejectedValue(new Error('db down'));
		await expect(loadAccountSummary('u1')).rejects.toThrow('db down');
	});
});

describe('loadOwnProfile', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		charactersDb.getStoredCharacters.mockResolvedValue([thrall, jaina]);
		profilesDb.getPreferences.mockResolvedValue({});
		profilesDb.hiddenAmong.mockResolvedValue(new Set());
		scoresDb.knownScores.mockResolvedValue(scores);
	});

	it('gives the same profile as the summary, without teams or the Discord link', async () => {
		expect(await loadOwnProfile('u1')).toEqual((await loadAccountSummary('u1')).profile);
		vi.clearAllMocks();
		await loadOwnProfile('u1');
		expect(teamsDb.listSavedTeams).not.toHaveBeenCalled();
		expect(discordDb.getLinkByUser).not.toHaveBeenCalled();
	});

	it('says whether the profile is private', async () => {
		profilesDb.getPreferences.mockResolvedValue({ publicProfile: false });
		expect(await loadOwnProfile('u1')).toMatchObject({ public: false, main: { name: 'Jaina' } });
	});

	it('is null when anything it needs fails', async () => {
		profilesDb.hiddenAmong.mockRejectedValue(new Error('down'));
		expect(await loadOwnProfile('u1')).toBeNull();
	});
});
