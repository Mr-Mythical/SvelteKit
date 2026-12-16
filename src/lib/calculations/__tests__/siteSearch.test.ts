import { describe, expect, it } from 'vitest';
import realmsData from '$lib/types/realms.json';
import {
	buildRealmIndex,
	guildSlug,
	parseSearch,
	regionForTimeZone,
	squash,
	titleCase,
	type SearchQuery,
	type SearchRegion,
	type TextQuery
} from '../siteSearch';

const index = buildRealmIndex(
	realmsData as Record<SearchRegion, { value: string; label: string }[]>
);

function text(query: SearchQuery | null): TextQuery {
	if (query?.type !== 'text') throw new Error(`expected a text query, got ${query?.type}`);
	return query.query;
}

function realmsOf(query: TextQuery): string[] {
	return query.realms.map((r) => `${r.region}/${r.slug}`);
}

describe('squash', () => {
	it('keeps letters and digits, without accents or case', () => {
		expect(squash("Kel'Thuzad")).toBe('kelthuzad');
		expect(squash('Aggra (Português)')).toBe('aggraportugues');
		expect(squash('Area 52')).toBe('area52');
	});
});

describe('parseSearch: names with realms', () => {
	it.each([
		'Thrall-TarrenMill',
		'thrall-tarren-mill',
		'Thrall Tarren Mill',
		'thrall, tarren mill',
		'Thrall @ Tarren Mill',
		'thrall/tarren-mill'
	])('reads %s as Thrall on Tarren Mill', (input) => {
		const query = text(parseSearch(input, index));
		expect(query.name.toLowerCase()).toBe('thrall');
		expect(realmsOf(query)).toContain('eu/tarren-mill');
		expect(query.realmExact).toBe(true);
	});

	it('takes a region before or after the rest', () => {
		const after = text(parseSearch('thrall draenor us', index));
		expect(after.region).toBe('us');
		expect(realmsOf(after)).toEqual(['us/draenor']);
		const before = text(parseSearch('(EU) thrall draenor', index));
		expect(before.region).toBe('eu');
		expect(realmsOf(before)).toEqual(['eu/draenor']);
	});

	it('puts the preferred region first when a realm exists in several', () => {
		expect(realmsOf(text(parseSearch('thrall draenor', index, 'eu')))[0]).toBe('eu/draenor');
		expect(realmsOf(text(parseSearch('thrall draenor', index, 'us')))[0]).toBe('us/draenor');
	});

	it('offers realms that start with what is typed so far', () => {
		const query = text(parseSearch('thrall tarr', index, 'eu'));
		expect(query.name).toBe('thrall');
		expect(query.realmExact).toBe(false);
		expect(realmsOf(query)).toContain('eu/tarren-mill');
	});

	it('reads a guild name followed by its realm', () => {
		for (const input of ['Pugs Anonymous Tarren Mill', 'Pugs Anonymous - Tarren Mill']) {
			const query = text(parseSearch(input, index));
			expect(query.name).toBe('Pugs Anonymous');
			expect(query.whole).toBe(input);
			expect(realmsOf(query)).toContain('eu/tarren-mill');
		}
	});
});

describe('parseSearch: a guild slug followed by its realm', () => {
	it('finds the realm after a pasted guild slug', () => {
		const query = text(parseSearch('pugs-anonymous tarren mill', index, 'eu'));
		expect(query.name).toBe('pugs-anonymous');
		expect(realmsOf(query)).toEqual(['eu/tarren-mill']);
		expect(guildSlug(query.name)).toBe('pugs-anonymous');
	});

	it('still reads a character with a hyphenated realm through the hyphen', () => {
		for (const input of ['Thrall-TarrenMill', 'thrall-tarren-mill']) {
			const query = text(parseSearch(input, index, 'eu'));
			expect(query.name.toLowerCase(), input).toBe('thrall');
			expect(realmsOf(query), input).toContain('eu/tarren-mill');
		}
	});
});

describe('parseSearch: names alone', () => {
	it('keeps a name without a realm whole', () => {
		expect(text(parseSearch('Draenor', index))).toMatchObject({ name: 'Draenor', realms: [] });
		expect(text(parseSearch('pugs anon', index))).toMatchObject({ name: 'pugs anon', realms: [] });
	});

	it('reads a guild slug as a name, not a name and realm', () => {
		expect(text(parseSearch('pugs-anonymous', index))).toMatchObject({
			name: 'pugs-anonymous',
			realms: []
		});
	});

	it('drops a trailing separator while the realm is still to come', () => {
		expect(text(parseSearch('Thrall-', index))).toMatchObject({ name: 'Thrall', realms: [] });
	});

	it('ignores input too short to search', () => {
		expect(parseSearch('', index)).toBeNull();
		expect(parseSearch(' a ', index)).toBeNull();
	});
});

describe('parseSearch: links', () => {
	it.each([
		['https://raider.io/characters/eu/tarren-mill/Thrall', 'character', 'Thrall'],
		[
			'https://worldofwarcraft.blizzard.com/en-gb/character/eu/tarren-mill/thrall',
			'character',
			'thrall'
		],
		['https://www.warcraftlogs.com/character/eu/tarren-mill/thrall?zone=44', 'character', 'thrall'],
		['https://mrmythical.com/character/eu/tarren-mill/thrall', 'character', 'thrall'],
		['eu/tarren-mill/thrall', 'character', 'thrall'],
		['https://raider.io/guilds/eu/tarren-mill/Pugs%20Anonymous', 'guild', 'Pugs Anonymous'],
		[
			'https://worldofwarcraft.blizzard.com/en-gb/guild/eu/tarren-mill/pugs-anonymous/',
			'guild',
			'pugs-anonymous'
		]
	])('reads %s', (input, kind, name) => {
		expect(parseSearch(input, index)).toEqual({
			type: 'link',
			target: { kind, region: 'eu', realm: 'tarren-mill', name }
		});
	});

	it('reads saved team links', () => {
		expect(parseSearch('https://mrmythical.com/t/MSVSBB', index)).toEqual({
			type: 'team',
			code: 'msvsbb'
		});
	});
});

describe('helpers', () => {
	it('slugs and title-cases guild names', () => {
		expect(guildSlug(' Pugs  Anonymous ')).toBe('pugs-anonymous');
		expect(titleCase('pugs-anonymous')).toBe('Pugs Anonymous');
		expect(titleCase('éclat de lune')).toBe('Éclat De Lune');
	});

	it.each([
		['Europe/Berlin', 'eu'],
		['Atlantic/Reykjavik', 'eu'],
		['America/New_York', 'us'],
		['America/Sao_Paulo', 'us'],
		['Australia/Sydney', 'us'],
		['Asia/Seoul', 'kr'],
		['Asia/Taipei', 'tw'],
		['Asia/Hong_Kong', 'tw'],
		['Asia/Macau', 'tw'],
		['Asia/Dubai', 'eu'],
		['Asia/Jerusalem', 'eu'],
		['Asia/Riyadh', 'eu'],
		['Asia/Qatar', 'eu'],
		['Asia/Beirut', 'eu'],
		['Asia/Tbilisi', 'eu'],
		['Asia/Yerevan', 'eu'],
		['Asia/Baku', 'eu'],
		['Asia/Almaty', 'eu'],
		['Atlantic/Azores', 'eu'],
		['Asia/Tokyo', null],
		['Asia/Shanghai', null],
		[undefined, null]
	])('guesses the region for %s', (zone, region) => {
		expect(regionForTimeZone(zone)).toBe(region);
	});
});
