import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredCharacter } from '$lib/data/myWow/userCharacters';
import type { SavedTeam } from '$lib/calculations/savedTeam';

const charactersDb = vi.hoisted(() => ({ getStoredCharacters: vi.fn() }));
const scoresDb = vi.hoisted(() => ({ knownScores: vi.fn() }));
const teamsDb = vi.hoisted(() => ({ listSavedTeams: vi.fn(), getSavedTeam: vi.fn() }));
const goalsDb = vi.hoisted(() => ({ listScoreGoals: vi.fn() }));
const prefsDb = vi.hoisted(() => ({ getPreferences: vi.fn() }));
const profiles = vi.hoisted(() => ({ loadCharacterProfile: vi.fn() }));
const rio = vi.hoisted(() => ({ getRegionTitle: vi.fn() }));

vi.mock('$lib/data/myWow/userCharacters', () => charactersDb);
vi.mock('$lib/db/playerCollection', () => scoresDb);
vi.mock('$lib/db/savedTeams', () => teamsDb);
vi.mock('$lib/db/scoreGoals', () => goalsDb);
vi.mock('$lib/db/publicProfiles', async (original) => ({
	...(await original<typeof import('$lib/db/publicProfiles')>()),
	getPreferences: prefsDb.getPreferences
}));
vi.mock('$lib/db/discordLinks', () => ({ getLinkByUser: vi.fn() }));
vi.mock('$lib/db/siteSearch', () => ({ searchCharacters: vi.fn(), searchGuilds: vi.fn() }));
vi.mock('$lib/db/guilds', () => ({ getGuild: vi.fn() }));
vi.mock('$lib/server/raiderioSeason', () => rio);
vi.mock('$lib/server/logger', () => ({ logServerError: vi.fn() }));
vi.mock('$lib/server/characterProfile', async (original) => ({
	...(await original<typeof import('../characterProfile')>()),
	loadCharacterProfile: profiles.loadCharacterProfile
}));

import { MAIN_PREFERENCE } from '$lib/account/preferences';
import { accountRegion, loadDashboard } from '../dashboard';

const NOW = new Date('2026-12-07T10:00:00Z');

function stored(name: string, realmSlug = 'tarren-mill'): StoredCharacter {
	return {
		region: 'eu',
		realmSlug,
		realmName: realmSlug === 'draenor' ? 'Draenor' : 'Tarren Mill',
		characterName: name,
		level: 90,
		className: 'Shaman',
		raceName: 'Orc',
		faction: 'HORDE',
		fetchedAt: new Date(0)
	};
}

function team(code: string, members: string[]): SavedTeam {
	return {
		code,
		userId: 'u1',
		name: `Team ${code}`,
		members,
		level: null,
		createdAt: new Date(0),
		updatedAt: new Date(0)
	};
}

const profile = (score: number) => ({
	key: { region: 'eu', realm: 'draenor', name: 'velen' },
	data: { armory: {}, score, runs: [], hasMythicPlus: true, weekRuns: [] },
	fetchedAt: NOW.toISOString(),
	stale: false,
	week: { gain: 21.5, since: NOW.toISOString() },
	history: []
});

beforeEach(() => {
	vi.clearAllMocks();
	charactersDb.getStoredCharacters.mockResolvedValue([
		stored('Thrall'),
		stored('Velen', 'draenor')
	]);
	scoresDb.knownScores.mockResolvedValue(
		new Map([
			['eu:tarren-mill:thrall', { score: 2533, className: 'Shaman' }],
			['eu:draenor:velen', { score: 2440, className: 'Priest' }]
		])
	);
	teamsDb.listSavedTeams.mockResolvedValue([]);
	goalsDb.listScoreGoals.mockResolvedValue([]);
	prefsDb.getPreferences.mockResolvedValue({});
	profiles.loadCharacterProfile.mockResolvedValue(profile(2533));
	rio.getRegionTitle.mockResolvedValue(null);
});

describe('loadDashboard', () => {
	it('shows the highest score when no main is picked', async () => {
		const dashboard = await loadDashboard('u1', NOW);
		expect(dashboard.characters.map((c) => c.key)).toEqual([
			'eu:tarren-mill:thrall',
			'eu:draenor:velen'
		]);
		expect(dashboard.main).toMatchObject({ key: 'eu:tarren-mill:thrall', score: 2533 });
		expect(dashboard.main?.summary).toMatchObject({ score: 2533, weekGain: 21.5 });
		expect(profiles.loadCharacterProfile).toHaveBeenCalledWith(
			{ region: 'eu', realm: 'tarren-mill', name: 'thrall' },
			{ now: NOW }
		);
	});

	it('shows the picked main with its goal and its latest team', async () => {
		prefsDb.getPreferences.mockResolvedValue({ [MAIN_PREFERENCE]: 'eu:draenor:velen' });
		goalsDb.listScoreGoals.mockResolvedValue([
			{
				region: 'eu',
				realm: 'draenor',
				characterName: 'Velen',
				targetScore: 2600,
				startScore: 2400,
				achievedAt: null
			}
		]);
		teamsDb.listSavedTeams.mockResolvedValue([
			team('AAAAAA', ['eu:tarren-mill:thrall']),
			team('BBBBBB', ['eu:draenor:velen', 'eu:tarren-mill:thrall'])
		]);
		profiles.loadCharacterProfile.mockResolvedValue(profile(2500));

		const dashboard = await loadDashboard('u1', NOW);
		expect(dashboard.main?.key).toBe('eu:draenor:velen');
		expect(dashboard.main?.summary?.goal).toMatchObject({ target: 2600, progress: 0.5 });
		expect(dashboard.main?.summary?.target).toEqual({
			label: 'Your goal',
			score: 2600,
			goal: true
		});
		expect(dashboard.team?.code).toBe('BBBBBB');
	});

	it('ignores a picked main that is no longer on the account', async () => {
		prefsDb.getPreferences.mockResolvedValue({ [MAIN_PREFERENCE]: 'eu:draenor:sylvanas' });
		const dashboard = await loadDashboard('u1', NOW);
		expect(dashboard.main?.key).toBe('eu:tarren-mill:thrall');
	});

	it('keeps the main without a summary when its profile cannot load', async () => {
		profiles.loadCharacterProfile.mockRejectedValue(new Error('Battle.net down'));
		const dashboard = await loadDashboard('u1', NOW);
		expect(dashboard.main).toMatchObject({
			key: 'eu:tarren-mill:thrall',
			score: 2533,
			summary: null
		});
	});

	it('keeps the known score without a summary when Mythic+ could not be loaded', async () => {
		profiles.loadCharacterProfile.mockResolvedValue({
			...profile(0),
			data: {
				armory: {},
				score: 0,
				runs: [],
				hasMythicPlus: false,
				mythicPlusUnavailable: true
			},
			stale: true
		});
		const dashboard = await loadDashboard('u1', NOW);
		expect(dashboard.main).toMatchObject({
			key: 'eu:tarren-mill:thrall',
			score: 2533,
			summary: null,
			stale: true
		});
	});

	it('has no main without characters', async () => {
		charactersDb.getStoredCharacters.mockResolvedValue([]);
		const dashboard = await loadDashboard('u1', NOW);
		expect(dashboard).toEqual({ characters: [], main: null, team: null });
		expect(profiles.loadCharacterProfile).not.toHaveBeenCalled();
	});
});

describe('accountRegion', () => {
	it("is the picked main's region, else where most characters are", async () => {
		prefsDb.getPreferences.mockResolvedValue({ [MAIN_PREFERENCE]: 'kr:azshara:wrathion' });
		expect(await accountRegion('u1')).toBe('kr');

		prefsDb.getPreferences.mockResolvedValue({});
		charactersDb.getStoredCharacters.mockResolvedValue([
			{ ...stored('Anduin'), region: 'us' },
			stored('Thrall'),
			stored('Velen', 'draenor')
		]);
		expect(await accountRegion('u1')).toBe('eu');

		charactersDb.getStoredCharacters.mockResolvedValue([]);
		expect(await accountRegion('u1')).toBeNull();
	});
});
