import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterHit, GuildHit, NameSearch } from '$lib/db/siteSearch';

const searchDb = vi.hoisted(() => ({ searchCharacters: vi.fn(), searchGuilds: vi.fn() }));
const guildsDb = vi.hoisted(() => ({ getGuild: vi.fn() }));
const teamsDb = vi.hoisted(() => ({ getSavedTeam: vi.fn() }));

vi.mock('$lib/db/siteSearch', () => searchDb);
vi.mock('$lib/db/guilds', () => guildsDb);
vi.mock('$lib/db/savedTeams', () => teamsDb);

import { searchSite } from '../siteSearch';

const thrall: CharacterHit = {
	region: 'eu',
	realm: 'tarren-mill',
	name: 'thrall',
	displayName: 'Thrall',
	className: 'Shaman',
	score: 2875.4
};
const thrallmar: CharacterHit = { ...thrall, name: 'thrallmar', displayName: 'Thrallmar' };
const pugs: GuildHit = {
	region: 'eu',
	realm: 'tarren-mill',
	slug: 'pugs-anonymous',
	name: 'Pugs Anonymous',
	realmName: 'Tarren Mill'
};

beforeEach(() => {
	vi.clearAllMocks();
	searchDb.searchCharacters.mockImplementation(async (search: NameSearch) =>
		search.prefix ? [thrall, thrallmar] : search.text === 'thrall' ? [thrall] : []
	);
	searchDb.searchGuilds.mockResolvedValue([]);
	guildsDb.getGuild.mockResolvedValue(null);
	teamsDb.getSavedTeam.mockResolvedValue(null);
});

describe('searchSite', () => {
	it('lists exact names first, then longer ones, each once', async () => {
		const results = await searchSite('thrall');
		expect(results.map((r) => r.href)).toEqual([
			'/character/eu/tarren-mill/thrall',
			'/character/eu/tarren-mill/thrallmar'
		]);
		expect(results[0]).toMatchObject({ name: 'Thrall', realmName: 'Tarren Mill', lookup: false });
	});

	it('searches only the typed realm and offers a name the site has not seen', async () => {
		const results = await searchSite('Velen-Draenor', 'eu');
		const search = searchDb.searchCharacters.mock.calls[0][0] as NameSearch;
		expect(search.realms?.[0]).toEqual({ region: 'eu', realm: 'draenor' });
		expect(results[0]).toMatchObject({
			type: 'character',
			name: 'Velen',
			href: '/character/eu/draenor/velen',
			lookup: true
		});
	});

	it('does not repeat a known character as an unseen one', async () => {
		const results = await searchSite('Thrall-TarrenMill');
		expect(results.filter((r) => r.href === '/character/eu/tarren-mill/thrall')).toHaveLength(1);
		expect(results[0].lookup).toBe(false);
	});

	it('offers an unseen guild only for a name that cannot be a character', async () => {
		const guild = await searchSite('Pugs Anonymous Tarren Mill');
		expect(guild).toEqual([
			expect.objectContaining({
				type: 'guild',
				name: 'Pugs Anonymous',
				href: '/guild/eu/tarren-mill/pugs-anonymous',
				lookup: true
			})
		]);
		const character = await searchSite('Method Draenor');
		expect(character.some((r) => r.type === 'guild')).toBe(false);
	});

	it('lists stored guilds after characters', async () => {
		searchDb.searchGuilds.mockResolvedValue([pugs]);
		const results = await searchSite('thrall');
		expect(results.at(-1)).toMatchObject({ type: 'guild', name: 'Pugs Anonymous' });
	});

	it('opens pasted links even for names the site has not seen', async () => {
		const [character] = await searchSite('https://raider.io/characters/us/area-52/Velen');
		expect(character).toMatchObject({
			href: '/character/us/area-52/velen',
			realmName: 'Area 52',
			lookup: true
		});
		guildsDb.getGuild.mockResolvedValue({ ...pugs, faction: null });
		const [guild] = await searchSite('https://raider.io/guilds/eu/tarren-mill/Pugs%20Anonymous');
		expect(guild).toMatchObject({ name: 'Pugs Anonymous', lookup: false });
	});

	it('opens pasted links for realms with accented slugs', async () => {
		const [character] = await searchSite(
			'https://mrmythical.com/character/eu/chants-%C3%A9ternels/examplechar'
		);
		expect(character).toMatchObject({
			href: `/character/eu/${encodeURIComponent('chants-éternels')}/examplechar`,
			realmName: 'Chants éternels',
			lookup: true
		});
		expect(searchDb.searchCharacters).toHaveBeenCalledWith(
			expect.objectContaining({ realms: [{ region: 'eu', realm: 'chants-éternels' }] })
		);
	});

	it('matches a squashed realm from an addon link to the stored character', async () => {
		const [character] = await searchSite('https://raider.io/characters/eu/tarrenmill/Thrall');
		expect(searchDb.searchCharacters).toHaveBeenCalledWith(
			expect.objectContaining({ realms: [{ region: 'eu', realm: 'tarren-mill' }] })
		);
		expect(character).toMatchObject({ href: '/character/eu/tarren-mill/thrall', lookup: false });
	});

	it('finds saved teams by link', async () => {
		teamsDb.getSavedTeam.mockResolvedValue({
			code: 'msvsbb',
			name: 'Tuesday crew',
			members: ['eu:tarren-mill:thrall', 'eu:tarren-mill:jaina']
		});
		expect(await searchSite('mrmythical.com/t/msvsbb')).toEqual([
			expect.objectContaining({ type: 'team', name: 'Tuesday crew', href: '/t/msvsbb', members: 2 })
		]);
	});

	it('returns nothing for input it cannot read', async () => {
		expect(await searchSite('x')).toEqual([]);
		expect(searchDb.searchCharacters).not.toHaveBeenCalled();
	});
});
