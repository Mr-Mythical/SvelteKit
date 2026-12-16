import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/auth/blizzardTokenCache', () => ({
	getOrRefreshBlizzardAccessToken: vi.fn(async () => 'test-token')
}));

const {
	ARMORY_REGIONS,
	combatStatsFromBlizzard,
	fetchArmoryProfile,
	fetchRaidProgress,
	isPermanentEnchant,
	paperDollFromStatistics,
	parseRaidProgress
} = await import('../armory');

/** A JSON response whose body records whether it was read or cancelled. */
function trackedJson(body: unknown, status = 200) {
	let released = false;
	const stream = new ReadableStream({
		start(controller) {
			controller.enqueue(new TextEncoder().encode(JSON.stringify(body)));
			controller.close();
		},
		cancel() {
			released = true;
		}
	});
	const res = new Response(stream, { status, headers: { 'content-type': 'application/json' } });
	return {
		res,
		released: () => released || res.bodyUsed
	};
}

const SUMMARY = {
	name: 'Testchar',
	level: 90,
	character_class: { name: 'Mage' },
	active_spec: { name: 'Frost' },
	realm: { slug: 'test-realm', name: 'Test Realm' },
	equipped_item_level: 300
};

const EQUIPMENT = {
	equipped_items: [
		{
			item: { id: 2002 },
			slot: { type: 'CHEST' },
			name: 'Test Robe',
			level: { value: 300 },
			bonus_list: [12846],
			inventory_type: { type: 'ROBE' },
			enchantments: [{ enchantment_id: 1, enchantment_slot: { type: 'PERMANENT' } }],
			sockets: [{ item: { id: 5 } }, {}],
			stats: [
				{ type: { type: 'INTELLECT' }, value: 500 },
				{ type: { type: 'STRENGTH' }, value: 500, is_negated: true },
				{ type: { type: 'CRIT_RATING' }, value: 120 }
			]
		},
		{
			item: { id: 2001 },
			slot: { type: 'HEAD' },
			name: 'Test Hood',
			level: { value: 300 },
			inventory_type: { type: 'HEAD' }
		}
	]
};

const STATISTICS = {
	strength: { effective: 100 },
	agility: { effective: 120 },
	intellect: { effective: 4000 },
	melee_crit: { rating: 200 },
	spell_crit: { rating: 900 },
	spell_haste: { rating: 700, value: 12.5 },
	mastery: { rating_normalized: 650 },
	versatility: 400
};

function stubBlizzard(routes: Record<string, () => Response>) {
	const fetchMock = vi.fn(async (input: string) => {
		const url = new URL(input);
		const tail = url.pathname.split('/').pop()!;
		const route = routes[tail] ?? routes.summary;
		return route!();
	});
	vi.stubGlobal('fetch', fetchMock);
	return fetchMock;
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('Battle.net parsing', () => {
	it('counts only the primary stat Battle.net applies to the character', () => {
		expect(combatStatsFromBlizzard(EQUIPMENT.equipped_items[0]!.stats!)).toEqual({
			primary_stat: 500,
			crit: 120,
			haste: 0,
			mastery: 0,
			versatility: 0
		});
		expect(combatStatsFromBlizzard([{ type: { type: 'STAMINA' }, value: 900 }])).toBeUndefined();
	});

	it('reads ratings, not percentages, from the character sheet', () => {
		expect(paperDollFromStatistics(STATISTICS)).toEqual({
			strength: 100,
			agility: 120,
			intellect: 4000,
			crit: 900,
			haste: 700,
			mastery: 650,
			versatility: 400
		});
		expect(paperDollFromStatistics({})).toBeNull();
	});

	it('treats enchants without a slot as permanent and temporary ones as not', () => {
		expect(isPermanentEnchant({})).toBe(true);
		expect(isPermanentEnchant({ enchantment_slot: { type: 'PERMANENT' } })).toBe(true);
		expect(isPermanentEnchant({ enchantment_slot: { type: 'TEMPORARY' } })).toBe(false);
	});

	it('keeps the latest expansion of raid progress', () => {
		const progress = parseRaidProgress({
			expansions: [
				{ instances: [{ instance: { name: 'Old Raid' }, modes: [] }] },
				{
					instances: [
						{
							instance: { name: 'New Raid' },
							modes: [
								{
									difficulty: { type: 'HEROIC' },
									progress: {
										completed_count: 1,
										total_count: 8,
										encounters: [{ encounter: { name: 'First Boss' }, completed_count: 3 }]
									}
								}
							]
						},
						{ instance: {}, modes: [] }
					]
				}
			]
		});
		expect(progress).toEqual([
			{
				name: 'New Raid',
				modes: [
					{
						difficulty: 'HEROIC',
						completed: 1,
						total: 8,
						encounters: [{ name: 'First Boss', kills: 3 }]
					}
				]
			}
		]);
	});
});

describe('fetchArmoryProfile', () => {
	it('builds the profile with gear in slot order, enchants, sockets and the paper doll', async () => {
		const fetchMock = stubBlizzard({
			summary: () => new Response(JSON.stringify(SUMMARY)),
			equipment: () => new Response(JSON.stringify(EQUIPMENT)),
			statistics: () => new Response(JSON.stringify(STATISTICS))
		});
		const profile = await fetchArmoryProfile('EU', "Test Realm's", 'Testchar');
		expect(profile).not.toBeNull();
		expect(profile!.realmSlug).toBe('test-realm');
		expect(profile!.equipped.map((p) => p.slot)).toEqual(['HEAD', 'CHEST']);
		expect(profile!.equipped[1]).toMatchObject({
			enchanted: true,
			sockets: { total: 2, filled: 1 },
			combatStats: { primary_stat: 500, crit: 120 }
		});
		expect(profile!.paperDoll?.intellect).toBe(4000);
		// The realm name is turned into Battle.net's slug spelling.
		expect(String(fetchMock.mock.calls[0]![0])).toContain('/test-realms/testchar');
		const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
		expect(init.signal).toBeInstanceOf(AbortSignal);
	});

	it('returns null for a missing character and frees every body', async () => {
		const summary = trackedJson({}, 404);
		const equipment = trackedJson({}, 404);
		const statistics = trackedJson({}, 404);
		stubBlizzard({
			summary: () => summary.res,
			equipment: () => equipment.res,
			statistics: () => statistics.res
		});
		expect(await fetchArmoryProfile('eu', 'test-realm', 'Nobody')).toBeNull();
		expect(summary.released()).toBe(true);
		expect(equipment.released()).toBe(true);
		expect(statistics.released()).toBe(true);
	});

	it('throws on a server error and frees the bodies it did not read', async () => {
		const equipment = trackedJson(EQUIPMENT);
		const statistics = trackedJson(STATISTICS);
		stubBlizzard({
			summary: () => new Response('{}', { status: 500 }),
			equipment: () => equipment.res,
			statistics: () => statistics.res
		});
		await expect(fetchArmoryProfile('eu', 'test-realm', 'Testchar')).rejects.toThrow(
			'Summary endpoint error: status 500'
		);
		expect(equipment.released()).toBe(true);
		expect(statistics.released()).toBe(true);
	});

	it('loads without a paper doll when statistics fail, freeing that body', async () => {
		const statistics = trackedJson({}, 500);
		stubBlizzard({
			summary: () => new Response(JSON.stringify(SUMMARY)),
			equipment: () => new Response(JSON.stringify(EQUIPMENT)),
			statistics: () => statistics.res
		});
		const profile = await fetchArmoryProfile('eu', 'test-realm', 'Testchar');
		expect(profile?.paperDoll).toBeNull();
		expect(statistics.released()).toBe(true);
	});

	it('retries a rate-limited request once', async () => {
		let summaryCalls = 0;
		stubBlizzard({
			summary: () => {
				summaryCalls += 1;
				return summaryCalls === 1
					? new Response('', { status: 429, headers: { 'retry-after': '0' } })
					: new Response(JSON.stringify(SUMMARY));
			},
			equipment: () => new Response(JSON.stringify(EQUIPMENT)),
			statistics: () => new Response(JSON.stringify(STATISTICS))
		});
		const profile = await fetchArmoryProfile('eu', 'test-realm', 'Testchar');
		expect(profile?.name).toBe('Testchar');
		expect(summaryCalls).toBe(2);
	});
});

describe('fetchRaidProgress', () => {
	it('returns null on a failed request and frees the body', async () => {
		const raids = trackedJson({}, 404);
		stubBlizzard({ raids: () => raids.res });
		expect(await fetchRaidProgress('eu', 'test-realm', 'Testchar')).toBeNull();
		expect(raids.released()).toBe(true);
	});

	it('returns null when the request throws', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => {
				throw new Error('network');
			})
		);
		expect(await fetchRaidProgress('eu', 'test-realm', 'Testchar')).toBeNull();
	});
});

describe('ARMORY_REGIONS', () => {
	it('is the site region list, lower case only', () => {
		expect([...ARMORY_REGIONS].sort()).toEqual(['eu', 'kr', 'tw', 'us']);
		expect(ARMORY_REGIONS.has('cn')).toBe(false);
		expect(ARMORY_REGIONS.has('EU')).toBe(false);
	});
});
