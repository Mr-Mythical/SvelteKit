import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
	getCharacterSnapshot: vi.fn(),
	saveCharacterSnapshot: vi.fn(),
	getCharacterWeeks: vi.fn()
}));
const lookups = vi.hoisted(() => ({
	getStoredRuns: vi.fn(),
	saveCharacterLookups: vi.fn()
}));
const apis = vi.hoisted(() => ({
	fetchArmoryProfile: vi.fn(),
	lookupCharacterSeason: vi.fn(),
	fetchRaiderIoExtras: vi.fn()
}));

vi.mock('$lib/db/characterSnapshots', () => db);
vi.mock('$lib/db/characterLookups', () => lookups);
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => ({}) }));
vi.mock('../armory', () => ({
	fetchArmoryProfile: apis.fetchArmoryProfile,
	fetchRaidProgress: vi.fn().mockResolvedValue(null)
}));
vi.mock('../characterRuns', async (original) => ({
	...(await original<typeof import('../characterRuns')>()),
	lookupCharacterSeason: apis.lookupCharacterSeason
}));
vi.mock('../raiderioCharacter', () => ({ fetchRaiderIoExtras: apis.fetchRaiderIoExtras }));

import { characterKeyFrom, CRAWLER_FRESH_FOR_MS, loadCharacterProfile } from '../characterProfile';

const key = { region: 'eu', realm: 'tarren-mill', name: 'thrall' };
const now = new Date('2026-12-07T12:00:00Z');
const armory = { name: 'Thrall', characterClass: 'Mage', activeSpec: 'Fire', equipped: [] };
const season = { id: 17, startsAt: new Date('2026-11-17T15:00:00Z') };
const timedAt = '2026-12-05T20:00:00.000Z';
const fireRun = {
	dungeon: 'Murder Row',
	mythic_level: 12,
	num_keystone_upgrades: 1,
	score: 320,
	completedAt: timedAt,
	specId: 63
};
const seasonProfile = (score: number) => ({
	season,
	result: {
		status: 'ok',
		profile: { score, runs: [fireRun], name: 'Thrall', className: 'Mage' }
	}
});
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60000);

function stored(ageMinutes: number, score = 2500) {
	return {
		data: { armory, score, runs: [], hasMythicPlus: true },
		score,
		fetchedAt: minutesAgo(ageMinutes)
	};
}

beforeEach(() => {
	vi.clearAllMocks();
	db.getCharacterWeeks.mockResolvedValue([]);
	db.saveCharacterSnapshot.mockResolvedValue(undefined);
	lookups.getStoredRuns.mockResolvedValue(null);
	lookups.saveCharacterLookups.mockResolvedValue(undefined);
	apis.fetchArmoryProfile.mockResolvedValue(armory);
	apis.lookupCharacterSeason.mockResolvedValue(seasonProfile(2600));
	apis.fetchRaiderIoExtras.mockResolvedValue({ ranks: null, weekRuns: [] });
});

describe('characterKeyFrom', () => {
	it('lowercases and slugs the URL parts', () => {
		expect(characterKeyFrom('EU', "Kel'Thuzad", 'Thrall')).toEqual({
			region: 'eu',
			realm: 'kelthuzad',
			name: 'thrall'
		});
	});

	it('turns realm names as the game spells them into slugs', () => {
		expect(characterKeyFrom('eu', 'tarrenmill', 'Braunerr')?.realm).toBe('tarren-mill');
		expect(characterKeyFrom('eu', 'TarrenMill', 'Braunerr')?.realm).toBe('tarren-mill');
		expect(characterKeyFrom('eu', 'Tarren Mill', 'Braunerr')?.realm).toBe('tarren-mill');
		expect(characterKeyFrom('eu', 'aggraportugues', 'Ëlf')).toEqual({
			region: 'eu',
			realm: 'aggra-português',
			name: 'ëlf'
		});
		expect(characterKeyFrom('us', 'area52', 'x')?.realm).toBe('area-52');
		// A realm the list doesn't know stays as given.
		expect(characterKeyFrom('eu', 'nowhere-realm', 'x')?.realm).toBe('nowhere-realm');
	});

	it('rejects unknown regions and empty names', () => {
		expect(characterKeyFrom('xx', 'realm', 'name')).toBeNull();
		expect(characterKeyFrom('eu', 'realm', ' ')).toBeNull();
	});
});

describe('loadCharacterProfile', () => {
	it('serves a recent stored copy without calling the APIs', async () => {
		db.getCharacterSnapshot.mockResolvedValue(stored(10));
		const profile = await loadCharacterProfile(key, { now });
		expect(apis.fetchArmoryProfile).not.toHaveBeenCalled();
		expect(profile?.data.score).toBe(2500);
		expect(profile?.stale).toBe(false);
	});

	it('fetches score and runs from Battle.net and only ranks and this week’s keys from Raider.IO', async () => {
		db.getCharacterSnapshot.mockResolvedValue(stored(150));
		const overall = { world: 900, region: 300, realm: 12 };
		const weekRuns = [
			{ dungeon: 'Murder Row', shortName: 'MR', level: 12, upgrades: 1, completedAt: timedAt }
		];
		apis.fetchRaiderIoExtras.mockResolvedValue({
			ranks: { overall, spec_63: { world: 50, region: 20, realm: 2 } },
			weekRuns
		});
		const profile = await loadCharacterProfile(key, { now });
		expect(apis.lookupCharacterSeason).toHaveBeenCalledWith('eu', 'tarren-mill', 'thrall');
		expect(profile?.data).toMatchObject({
			score: 2600,
			runs: [fireRun],
			hasMythicPlus: true,
			weekRuns
		});
		// The spec rank follows the spec Battle.net says the runs were timed as.
		expect(profile?.data.ranks).toEqual({
			overall,
			spec: { specName: 'Fire', world: 50, region: 20, realm: 2 }
		});
		expect(db.saveCharacterSnapshot).toHaveBeenCalledWith(
			key,
			expect.objectContaining({ score: 2600 }),
			2600,
			now,
			expect.anything()
		);
	});

	it('leaves a due fetch to the page when asked to, and serves the stored copy at once', async () => {
		db.getCharacterSnapshot.mockResolvedValue(stored(150));
		const profile = await loadCharacterProfile(key, { now, deferFetch: true });
		expect(apis.fetchArmoryProfile).not.toHaveBeenCalled();
		expect(profile).toMatchObject({ refreshDue: true, stale: false, data: { score: 2500 } });
		expect(profile?.fetchedAt).toBe(minutesAgo(150).toISOString());

		// A copy that is not due is not marked.
		db.getCharacterSnapshot.mockResolvedValue(stored(10));
		expect((await loadCharacterProfile(key, { now, deferFetch: true }))?.refreshDue).toBe(false);
		expect(apis.fetchArmoryProfile).not.toHaveBeenCalled();
	});

	it('fetches at once with nothing stored, even when asked to leave it to the page', async () => {
		db.getCharacterSnapshot.mockResolvedValue(null);
		const profile = await loadCharacterProfile(key, { now, deferFetch: true });
		expect(apis.fetchArmoryProfile).toHaveBeenCalledTimes(1);
		expect(profile?.refreshDue).toBe(false);
	});

	it('fetches for the refresh button whatever the page was told', async () => {
		db.getCharacterSnapshot.mockResolvedValue(stored(150));
		const profile = await loadCharacterProfile(key, { now, refresh: true });
		expect(apis.fetchArmoryProfile).toHaveBeenCalledTimes(1);
		expect(profile?.refreshDue).toBe(false);
	});

	it('serves a copy under two hours old without a fetch', async () => {
		db.getCharacterSnapshot.mockResolvedValue(stored(119));
		const profile = await loadCharacterProfile(key, { now });
		expect(apis.fetchArmoryProfile).not.toHaveBeenCalled();
		expect(profile?.refreshDue).toBe(false);
	});

	it('reads the weeks with the stored copy, and again only after a fetch', async () => {
		db.getCharacterSnapshot.mockResolvedValue(stored(10));
		await loadCharacterProfile(key, { now });
		expect(db.getCharacterWeeks).toHaveBeenCalledTimes(1);

		// A fetch writes this week's row: what was read before it is out of date.
		db.getCharacterWeeks.mockClear();
		db.getCharacterSnapshot.mockResolvedValue(stored(150));
		const before = { weekStart: new Date(0), baselineScore: 1, endScore: 1, baselineAt: now };
		const after = { weekStart: new Date(0), baselineScore: 1, endScore: 2, baselineAt: now };
		db.getCharacterWeeks.mockResolvedValueOnce([before]).mockResolvedValueOnce([after]);
		const profile = await loadCharacterProfile(key, { now });
		expect(db.getCharacterWeeks).toHaveBeenCalledTimes(2);
		expect(profile?.history).toEqual([{ weekStart: new Date(0).toISOString(), score: 2 }]);
	});

	it('stores the lookup with the newer earlier copy of the runs, for the weekly rows', async () => {
		db.getCharacterSnapshot.mockResolvedValue(stored(150));
		const fromGuild = { runs: [], checkedAt: minutesAgo(30) };
		lookups.getStoredRuns.mockResolvedValue(fromGuild);
		await loadCharacterProfile(key, { now });
		const [[lookup], at, opts] = lookups.saveCharacterLookups.mock.calls[0];
		expect(lookup).toMatchObject({
			key,
			displayName: 'Thrall',
			className: 'Mage',
			specName: 'Fire',
			previous: fromGuild,
			profile: { score: 2600 }
		});
		expect(at).toBe(now);
		expect(opts).toMatchObject({ seasonStart: season.startsAt });

		// The page's own copy wins when it is newer.
		lookups.saveCharacterLookups.mockClear();
		lookups.getStoredRuns.mockResolvedValue({ runs: [], checkedAt: minutesAgo(180) });
		await loadCharacterProfile(key, { now });
		expect(lookups.saveCharacterLookups.mock.calls[0][0][0].previous).toEqual({
			runs: [],
			checkedAt: minutesAgo(150)
		});
	});

	it('keeps the stored copy when only the Mythic+ lookup fails', async () => {
		db.getCharacterSnapshot.mockResolvedValue(stored(150));
		apis.lookupCharacterSeason.mockResolvedValue({ season, result: { status: 'error' } });
		const profile = await loadCharacterProfile(key, { now });
		expect(profile).toMatchObject({ stale: true, data: { score: 2500 } });
		expect(db.saveCharacterSnapshot).not.toHaveBeenCalled();
		expect(lookups.saveCharacterLookups).not.toHaveBeenCalled();
	});

	it('keeps Raider.IO’s last ranks and keys when it doesn’t answer', async () => {
		const old = stored(150);
		const ranks = { overall: { world: 1, region: 1, realm: 1 }, spec: null };
		db.getCharacterSnapshot.mockResolvedValue({
			...old,
			data: { ...old.data, ranks, weekRuns: [] }
		});
		apis.fetchRaiderIoExtras.mockResolvedValue(null);
		const profile = await loadCharacterProfile(key, { now });
		expect(profile?.data).toMatchObject({ score: 2600, ranks, weekRuns: [] });
	});

	it('serves an older stored copy when the caller allows one, as for a crawler', async () => {
		db.getCharacterSnapshot.mockResolvedValue(stored(150));
		const profile = await loadCharacterProfile(key, { now, freshForMs: CRAWLER_FRESH_FOR_MS });
		expect(apis.fetchArmoryProfile).not.toHaveBeenCalled();
		expect(db.saveCharacterSnapshot).not.toHaveBeenCalled();
		expect(profile?.data.score).toBe(2500);

		// Past that age it is fetched again, and a character never stored is fetched at once.
		db.getCharacterSnapshot.mockResolvedValue(stored(24 * 60));
		await loadCharacterProfile(key, { now, freshForMs: CRAWLER_FRESH_FOR_MS });
		expect(apis.fetchArmoryProfile).toHaveBeenCalledTimes(1);
		db.getCharacterSnapshot.mockResolvedValue(null);
		await loadCharacterProfile(key, { now, freshForMs: CRAWLER_FRESH_FOR_MS });
		expect(apis.fetchArmoryProfile).toHaveBeenCalledTimes(2);
	});

	it('still lets the refresh button fetch a copy a crawler would be served', async () => {
		db.getCharacterSnapshot.mockResolvedValue(stored(10));
		await loadCharacterProfile(key, { now, refresh: true, freshForMs: CRAWLER_FRESH_FOR_MS });
		expect(apis.fetchArmoryProfile).toHaveBeenCalledTimes(1);
	});

	it('only lets the refresh button fetch after five minutes', async () => {
		db.getCharacterSnapshot.mockResolvedValue(stored(3));
		await loadCharacterProfile(key, { refresh: true, now });
		expect(apis.fetchArmoryProfile).not.toHaveBeenCalled();

		db.getCharacterSnapshot.mockResolvedValue(stored(6));
		await loadCharacterProfile(key, { refresh: true, now });
		expect(apis.fetchArmoryProfile).toHaveBeenCalledTimes(1);
	});

	it('serves the stored copy marked stale when the APIs fail', async () => {
		db.getCharacterSnapshot.mockResolvedValue(stored(150));
		apis.fetchArmoryProfile.mockRejectedValue(new Error('down'));
		const profile = await loadCharacterProfile(key, { now });
		expect(profile?.stale).toBe(true);
		expect(profile?.data.score).toBe(2500);
	});

	it('throws when the APIs fail and nothing is stored', async () => {
		db.getCharacterSnapshot.mockResolvedValue(null);
		apis.fetchArmoryProfile.mockRejectedValue(new Error('down'));
		await expect(loadCharacterProfile(key, { now })).rejects.toThrow('down');
	});

	it('returns null for a character Battle.net does not know', async () => {
		db.getCharacterSnapshot.mockResolvedValue(null);
		apis.fetchArmoryProfile.mockResolvedValue(null);
		expect(await loadCharacterProfile(key, { now })).toBeNull();
		expect(db.saveCharacterSnapshot).not.toHaveBeenCalled();
	});

	it('keeps a character with no Mythic+ data, at score 0', async () => {
		db.getCharacterSnapshot.mockResolvedValue(null);
		apis.lookupCharacterSeason.mockResolvedValue({ season, result: { status: 'none' } });
		const profile = await loadCharacterProfile(key, { now });
		expect(profile?.data).toMatchObject({ score: 0, runs: [], hasMythicPlus: false });
		expect(lookups.saveCharacterLookups.mock.calls[0][0][0].profile).toBeNull();
	});

	it('reports this week’s gain from the weekly row', async () => {
		db.getCharacterSnapshot.mockResolvedValue(stored(10, 2533));
		db.getCharacterWeeks.mockResolvedValue([
			{
				weekStart: new Date('2026-12-02T04:00:00Z'),
				baselineScore: 2490,
				baselineAt: new Date('2026-12-01T20:00:00Z'),
				endScore: 2533
			}
		]);
		const profile = await loadCharacterProfile(key, { now });
		expect(profile?.week).toEqual({
			gain: 43,
			since: '2026-12-01T20:00:00.000Z',
			fromReset: false
		});
		expect(profile?.history).toEqual([{ weekStart: '2026-12-02T04:00:00.000Z', score: 2533 }]);

		db.getCharacterWeeks.mockResolvedValue([
			{
				weekStart: new Date('2026-12-02T04:00:00Z'),
				baselineScore: 2490,
				baselineAt: new Date('2026-12-02T04:00:00Z'),
				endScore: 2533
			}
		]);
		expect((await loadCharacterProfile(key, { now }))?.week?.fromReset).toBe(true);
	});
});
