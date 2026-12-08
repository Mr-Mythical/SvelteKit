import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProfileCharacterRow } from '$lib/calculations/publicProfile';

const profilesDb = vi.hoisted(() => ({ guildPlayerCharacters: vi.fn(), hiddenAmong: vi.fn() }));
const scoresDb = vi.hoisted(() => ({ knownScores: vi.fn() }));
const badges = vi.hoisted(() => ({ supporterBadges: vi.fn() }));
const db = vi.hoisted(() => ({ connection: 'one' }));

vi.mock('$lib/db/publicProfiles', () => profilesDb);
vi.mock('$lib/db/playerCollection', () => scoresDb);
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => db }));
vi.mock('$lib/server/supporterBadges', () => badges);

import { loadGuildPlayers } from '../guildPlayers';

const guild = { region: 'eu', realm: 'tarren-mill', slug: 'pugs-anonymous' };

function row(name: string, overrides: Partial<ProfileCharacterRow> = {}): ProfileCharacterRow {
	return {
		userId: 'u1',
		// An account that never chose: public.
		preferences: {},
		fetchedAt: new Date('2026-12-01T10:00:00Z'),
		region: 'eu',
		realmSlug: 'tarren-mill',
		characterName: name,
		className: 'Shaman',
		level: 90,
		...overrides
	};
}

const key = (name: string) => `eu:tarren-mill:${name}`;
const roster = new Set([key('thrall'), key('jaina'), key('ünï')]);
const hide = { publicProfile: false };

beforeEach(() => {
	vi.clearAllMocks();
	profilesDb.guildPlayerCharacters.mockResolvedValue([
		row('Thrall', { preferences: { mainCharacter: key('thrall') } }),
		row('Jaina', { preferences: { mainCharacter: key('thrall') } }),
		row('Ünï', { userId: 'u2' })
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
		const { players, viewerPrivate } = await loadGuildPlayers(guild, roster);
		expect(profilesDb.guildPlayerCharacters).toHaveBeenCalledWith(guild, db);
		expect(profilesDb.hiddenAmong.mock.calls[0][1]).toBe(db);
		expect(scoresDb.knownScores.mock.calls[0][1]).toBe(db);
		expect(players.map((p) => [p.main.name, p.scores, p.here.map((c) => c.name)])).toEqual([
			['Thrall', [3250], ['Thrall']],
			['Ünï', [2100], ['Ünï']]
		]);
		expect(players[0].main).toMatchObject({ href: '/character/eu/tarren-mill/thrall' });
		expect(players.map((p) => p.supporter)).toEqual([false, true]);
		expect(viewerPrivate).toBe(false);
	});

	it('names no account: players are known by their main character', async () => {
		const loaded = await loadGuildPlayers(guild, roster, { viewerId: 'u2' });
		expect(JSON.stringify(loaded)).not.toMatch(/u1|u2|battletag|#\d/i);
	});

	it('marks the viewer’s own account when told who is looking', async () => {
		const you = async (viewerId?: string | null) =>
			(await loadGuildPlayers(guild, roster, { viewerId })).players.map((p) => p.you);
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
	});

	it('asks for the badges of the characters it can show only', async () => {
		await loadGuildPlayers(guild, roster);
		// Jaina's page is hidden.
		expect(badges.supporterBadges.mock.calls[0][0]).toEqual([key('thrall'), key('ünï')]);

		profilesDb.guildPlayerCharacters.mockResolvedValue([
			row('Thrall', { preferences: hide }),
			row('Ünï', { userId: 'u2' })
		]);
		badges.supporterBadges.mockClear();
		await loadGuildPlayers(guild, roster);
		// Nor those of a private account.
		expect(badges.supporterBadges.mock.calls[0][0]).toEqual([key('ünï')]);
	});

	it('lists an account that chose public like one that never chose', async () => {
		profilesDb.guildPlayerCharacters.mockResolvedValue([
			row('Thrall', { preferences: { publicProfile: true } }),
			row('Ünï', { userId: 'u2' })
		]);
		const { players } = await loadGuildPlayers(guild, roster);
		expect(players.map((p) => p.main.name)).toEqual(['Thrall', 'Ünï']);
	});

	it('never lists a private profile, and tells its own player why they are missing', async () => {
		profilesDb.guildPlayerCharacters.mockResolvedValue([
			row('Thrall', { preferences: hide }),
			row('Jaina', { preferences: hide }),
			row('Ünï', { userId: 'u2' })
		]);
		const visitor = await loadGuildPlayers(guild, roster);
		expect(visitor.players.map((p) => p.main.name)).toEqual(['Ünï']);
		expect(visitor.viewerPrivate).toBe(false);
		// The listed player is told nothing either.
		expect((await loadGuildPlayers(guild, roster, { viewerId: 'u2' })).viewerPrivate).toBe(false);

		const owner = await loadGuildPlayers(guild, roster, { viewerId: 'u1' });
		expect(owner.players.map((p) => p.main.name)).toEqual(['Ünï']);
		expect(owner.viewerPrivate).toBe(true);
	});

	it('says nothing to a private player whose characters here are all hidden', async () => {
		profilesDb.guildPlayerCharacters.mockResolvedValue([
			row('Jaina', { preferences: hide }),
			row('Velen', { preferences: hide, realmSlug: 'draenor' })
		]);
		const owner = await loadGuildPlayers(guild, roster, { viewerId: 'u1' });
		expect(owner).toEqual({ players: [], viewerPrivate: false });
	});

	it('counts a character two accounts list for the one that read it last', async () => {
		profilesDb.hiddenAmong.mockResolvedValue(new Set());
		profilesDb.guildPlayerCharacters.mockResolvedValue([
			row('Thrall', { fetchedAt: new Date('2026-11-01T10:00:00Z') }),
			row('Jaina', { fetchedAt: new Date('2026-11-01T10:00:00Z') }),
			// Thrall moved to another Battle.net account, which is private.
			row('Thrall', { userId: 'u2', preferences: hide })
		]);
		const { players } = await loadGuildPlayers(guild, roster);
		expect(players.map((p) => [p.main.name, p.here.map((c) => c.name)])).toEqual([
			['Jaina', ['Jaina']]
		]);
	});

	it('asks nothing more when no member signed in', async () => {
		profilesDb.guildPlayerCharacters.mockResolvedValue([]);
		expect(await loadGuildPlayers(guild, roster, { viewerId: 'u1' })).toEqual({
			players: [],
			viewerPrivate: false
		});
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
		const { players } = await loadGuildPlayers(guild, new Set([key('alt0')]));
		expect(scoresDb.knownScores).toHaveBeenCalledTimes(3);
		expect(players[0].scores).toHaveLength(600);
	});

	it('passes on who keeps the page’s work alive after it answered', async () => {
		const waitUntil = vi.fn();
		await loadGuildPlayers(guild, roster, { waitUntil });
		expect(badges.supporterBadges.mock.calls[0][1]).toBe(waitUntil);
	});
});
