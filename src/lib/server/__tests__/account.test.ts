import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredCharacter } from '$lib/data/myWow/userCharacters';
import type { KnownScore } from '$lib/db/playerCollection';
import type { SavedTeam } from '$lib/calculations/savedTeam';

const charactersDb = vi.hoisted(() => ({ getStoredCharacters: vi.fn() }));
const scoresDb = vi.hoisted(() => ({ knownScores: vi.fn() }));
const teamsDb = vi.hoisted(() => ({ listSavedTeams: vi.fn(), getSavedTeam: vi.fn() }));
const discordDb = vi.hoisted(() => ({ getLinkByUser: vi.fn() }));
const profilesDb = vi.hoisted(() => ({ getProfileOwner: vi.fn() }));

vi.mock('$lib/data/myWow/userCharacters', () => charactersDb);
vi.mock('$lib/db/playerCollection', () => scoresDb);
vi.mock('$lib/db/savedTeams', () => teamsDb);
vi.mock('$lib/db/discordLinks', () => discordDb);
vi.mock('$lib/db/publicProfiles', () => profilesDb);
vi.mock('$lib/db/siteSearch', () => ({ searchCharacters: vi.fn(), searchGuilds: vi.fn() }));
vi.mock('$lib/db/guilds', () => ({ getGuild: vi.fn() }));
vi.mock('$lib/server/logger', () => ({ logServerError: vi.fn() }));

import { accountCharacters, guildsOf, loadAccountSummary } from '../account';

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
		profilesDb.getProfileOwner.mockResolvedValue({
			userId: 'u1',
			battletag: 'Thrall#1234',
			preferences: {}
		});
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
		expect(scoresDb.knownScores).toHaveBeenCalledWith([
			{ region: 'eu', realm: 'tarren-mill', name: 'thrall' },
			{ region: 'eu', realm: 'tarren-mill', name: 'jaina' }
		]);
	});

	it('gives the address of the profile and whether it is public', async () => {
		expect((await loadAccountSummary('u1')).profile).toEqual({
			path: '/profile/Thrall-1234',
			public: true
		});
		profilesDb.getProfileOwner.mockResolvedValue({
			userId: 'u1',
			battletag: 'Thrall#1234',
			preferences: { publicProfile: false }
		});
		expect((await loadAccountSummary('u1')).profile).toEqual({
			path: '/profile/Thrall-1234',
			public: false
		});
	});

	it('has no profile address for an account without a BattleTag', async () => {
		profilesDb.getProfileOwner.mockResolvedValue(null);
		expect((await loadAccountSummary('u1')).profile).toBeNull();
		profilesDb.getProfileOwner.mockResolvedValue({
			userId: 'u1',
			battletag: 'Unknown',
			preferences: { publicProfile: true }
		});
		expect((await loadAccountSummary('u1')).profile).toBeNull();
	});

	it('still loads when scores, the Discord link and the profile fail', async () => {
		scoresDb.knownScores.mockRejectedValue(new Error('db down'));
		discordDb.getLinkByUser.mockRejectedValue(new Error('db down'));
		profilesDb.getProfileOwner.mockRejectedValue(new Error('db down'));
		const summary = await loadAccountSummary('u1');
		expect(summary.characters.every((c) => c.score === null)).toBe(true);
		expect(summary.discordLinked).toBe(false);
		expect(summary.profile).toBeNull();
	});

	it('fails when the characters cannot load', async () => {
		charactersDb.getStoredCharacters.mockRejectedValue(new Error('db down'));
		await expect(loadAccountSummary('u1')).rejects.toThrow('db down');
	});
});
