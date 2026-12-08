import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayerCharacterRow } from '$lib/db/publicProfiles';

const profilesDb = vi.hoisted(() => ({ guildPlayerCharacters: vi.fn(), hiddenAmong: vi.fn() }));
const scoresDb = vi.hoisted(() => ({ knownScores: vi.fn() }));
const badges = vi.hoisted(() => ({ supporterBadges: vi.fn() }));
const db = vi.hoisted(() => ({ connection: 'one' }));

vi.mock('$lib/db/publicProfiles', () => profilesDb);
vi.mock('$lib/db/playerCollection', () => scoresDb);
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => db }));
vi.mock('$lib/db/accountLookups', () => ({
	lookupKey: (key: { region: string; realm: string; name: string }) =>
		`${key.region}:${key.realm}:${key.name}`
}));
vi.mock('$lib/server/supporterBadges', () => badges);

import { loadGuildPlayers } from '../guildPlayers';

const guild = { region: 'eu', realm: 'tarren-mill', slug: 'pugs-anonymous' };

function row(name: string, overrides: Partial<PlayerCharacterRow> = {}): PlayerCharacterRow {
	return {
		userId: 'u1',
		battletag: 'Thrall#1234',
		// An account that never chose: public.
		preferences: {},
		region: 'eu',
		realmSlug: 'tarren-mill',
		realmName: 'Tarren Mill',
		characterName: name,
		className: 'Shaman',
		level: 90,
		...overrides
	};
}

const key = (name: string) => `eu:tarren-mill:${name}`;
const roster = new Set([key('thrall'), key('jaina'), key('ünï')]);

beforeEach(() => {
	vi.clearAllMocks();
	profilesDb.guildPlayerCharacters.mockResolvedValue([
		row('Thrall', { preferences: { mainCharacter: key('thrall') } }),
		row('Jaina', { preferences: { mainCharacter: key('thrall') } }),
		row('Ünï', { userId: 'u2', battletag: 'Other#5678' })
	]);
	profilesDb.hiddenAmong.mockResolvedValue(new Set([key('jaina')]));
	scoresDb.knownScores.mockResolvedValue(
		new Map([
			[key('thrall'), { score: 3250, className: 'Shaman' }],
			[key('ünï'), { score: 2100, className: 'Druid' }]
		])
	);
	badges.supporterBadges.mockResolvedValue([key('ünï')]);
});

describe('loadGuildPlayers', () => {
	it('builds the players from one connection', async () => {
		const players = await loadGuildPlayers(guild, roster);
		expect(profilesDb.guildPlayerCharacters).toHaveBeenCalledWith(guild, db);
		expect(profilesDb.hiddenAmong.mock.calls[0][1]).toBe(db);
		expect(scoresDb.knownScores.mock.calls[0][1]).toBe(db);
		expect(players.map((p) => [p.battletag, p.scores, p.here.map((c) => c.name)])).toEqual([
			['Thrall#1234', [3250], ['Thrall']],
			['Other#5678', [2100], ['Ünï']]
		]);
		expect(players[0].main).toMatchObject({ name: 'Thrall' });
		expect(players.map((p) => p.supporter)).toEqual([false, true]);
	});

	it('marks the viewer’s own account when told who is looking', async () => {
		const you = async (viewerId?: string | null) =>
			(await loadGuildPlayers(guild, roster, { viewerId })).map((p) => p.you);
		expect(await you('u2')).toEqual([false, true]);
		expect(await you(null)).toEqual([false, false]);
		expect(await you()).toEqual([false, false]);
	});

	it('looks characters up by their lowercase name, letters outside ASCII too', async () => {
		await loadGuildPlayers(guild, roster);
		const expected = [
			{ region: 'eu', realm: 'tarren-mill', name: 'thrall' },
			{ region: 'eu', realm: 'tarren-mill', name: 'jaina' },
			{ region: 'eu', realm: 'tarren-mill', name: 'ünï' }
		];
		expect(profilesDb.hiddenAmong.mock.calls[0][0]).toEqual(expected);
		expect(scoresDb.knownScores.mock.calls[0][0]).toEqual(expected);
		expect(badges.supporterBadges.mock.calls[0][0]).toEqual([
			key('thrall'),
			key('jaina'),
			key('ünï')
		]);
	});

	it('lists an account that chose public like one that never chose', async () => {
		profilesDb.guildPlayerCharacters.mockResolvedValue([
			row('Thrall', { preferences: { publicProfile: true } }),
			row('Ünï', { userId: 'u2', battletag: 'Other#5678' })
		]);
		const players = await loadGuildPlayers(guild, roster);
		expect(players.map((p) => p.battletag)).toEqual(['Thrall#1234', 'Other#5678']);
	});

	it('never lists a private profile, whatever the query returned', async () => {
		profilesDb.guildPlayerCharacters.mockResolvedValue([
			row('Thrall', { preferences: { publicProfile: false } }),
			row('Jaina', { preferences: { publicProfile: false } }),
			row('Ünï', { userId: 'u2', battletag: 'Other#5678' })
		]);
		const players = await loadGuildPlayers(guild, roster);
		expect(players.map((p) => p.battletag)).toEqual(['Other#5678']);
		// Nothing is asked about the private account's characters either.
		expect(profilesDb.hiddenAmong.mock.calls[0][0]).toEqual([
			{ region: 'eu', realm: 'tarren-mill', name: 'ünï' }
		]);

		profilesDb.guildPlayerCharacters.mockResolvedValue([
			row('Thrall', { preferences: { publicProfile: false } })
		]);
		profilesDb.hiddenAmong.mockClear();
		expect(await loadGuildPlayers(guild, roster)).toEqual([]);
		expect(profilesDb.hiddenAmong).not.toHaveBeenCalled();
	});

	it('asks nothing more when no member has a public profile', async () => {
		profilesDb.guildPlayerCharacters.mockResolvedValue([]);
		expect(await loadGuildPlayers(guild, roster)).toEqual([]);
		expect(profilesDb.hiddenAmong).not.toHaveBeenCalled();
		expect(scoresDb.knownScores).not.toHaveBeenCalled();
		expect(badges.supporterBadges).not.toHaveBeenCalled();
	});

	it('reads the scores of a large guild in several statements', async () => {
		const many = Array.from({ length: 600 }, (_, i) => row(`Alt${i}`));
		profilesDb.guildPlayerCharacters.mockResolvedValue(many);
		profilesDb.hiddenAmong.mockResolvedValue(new Set());
		scoresDb.knownScores.mockImplementation(async (keys: { name: string }[]) => {
			// At most 800 values in a statement, three for each character.
			expect(keys.length).toBeLessThanOrEqual(266);
			return new Map(keys.map((k) => [key(k.name), { score: 2000, className: null }]));
		});
		const players = await loadGuildPlayers(guild, new Set([key('alt0')]));
		expect(scoresDb.knownScores).toHaveBeenCalledTimes(3);
		expect(players[0].scores).toHaveLength(600);
	});
});
