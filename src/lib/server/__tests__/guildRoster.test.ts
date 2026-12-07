import { describe, expect, it, vi } from 'vitest';
import {
	fetchGuild,
	guildSlugCandidates,
	guildSlugFromHref,
	parseGuildInfo,
	parseRoster
} from '../guildRoster';

describe('guild slugs', () => {
	it('turns a typed name into Battle.net slugs to try', () => {
		expect(guildSlugCandidates('  Pugs  Anonymous ')).toEqual(['pugs-anonymous']);
		expect(guildSlugCandidates("Kel'Thuzad's Finest")).toEqual([
			"kel'thuzad's-finest",
			'kelthuzads-finest'
		]);
		expect(guildSlugCandidates('   ')).toEqual([]);
	});

	it('reads the slug from a Battle.net guild link', () => {
		expect(
			guildSlugFromHref(
				'https://eu.api.blizzard.com/data/wow/guild/tarren-mill/pugs-anonymous?namespace=profile-eu'
			)
		).toBe('pugs-anonymous');
		expect(
			guildSlugFromHref('https://eu.api.blizzard.com/data/wow/guild/draenor/%C3%A9cho?x=1')
		).toBe('écho');
		expect(guildSlugFromHref(undefined)).toBeNull();
		expect(guildSlugFromHref('https://example.com/nothing')).toBeNull();
	});
});

describe('guild parsing', () => {
	it('reads the summary', () => {
		expect(
			parseGuildInfo({
				name: 'Pugs Anonymous',
				faction: { type: 'HORDE', name: 'Horde' },
				realm: { name: 'Tarren Mill', slug: 'tarren-mill' },
				member_count: 3
			})
		).toEqual({ name: 'Pugs Anonymous', realmName: 'Tarren Mill', faction: 'HORDE' });
		expect(parseGuildInfo({})).toBeNull();
	});

	it('reads roster members with class names', () => {
		expect(
			parseRoster({
				members: [
					{
						character: {
							name: 'Thrall',
							realm: { slug: 'Tarren-Mill' },
							level: 90,
							playable_class: { id: 8 }
						},
						rank: 0
					},
					{ character: { name: 'Lowbie', realm: { slug: 'draenor' }, level: 12 } },
					{ character: { name: 'Broken' }, rank: 2 }
				]
			})
		).toEqual([
			{ name: 'Thrall', realmSlug: 'tarren-mill', level: 90, className: 'Mage', rank: 0 },
			{ name: 'Lowbie', realmSlug: 'draenor', level: 12, className: null, rank: 99 }
		]);
	});

	it('tries each slug until one is a guild', async () => {
		const get = vi.fn(async (path: string) => {
			if (!path.includes('/kelthuzads-finest')) return null;
			return path.endsWith('/roster') ? { members: [] } : { name: "Kel'Thuzad's Finest" };
		});
		const found = await fetchGuild(get, 'tarren-mill', guildSlugCandidates("Kel'Thuzad's Finest"));
		expect(found?.slug).toBe('kelthuzads-finest');
		expect(found?.info.name).toBe("Kel'Thuzad's Finest");
		expect(await fetchGuild(get, 'tarren-mill', ['nope'])).toBeNull();
	});
});
