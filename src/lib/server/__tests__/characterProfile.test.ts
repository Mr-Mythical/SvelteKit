import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
	getCharacterSnapshot: vi.fn(),
	saveCharacterSnapshot: vi.fn(),
	getCharacterWeeks: vi.fn()
}));
const apis = vi.hoisted(() => ({
	fetchArmoryProfile: vi.fn(),
	fetchCharacterRuns: vi.fn()
}));

vi.mock('$lib/db/characterSnapshots', () => db);
vi.mock('../armory', () => ({
	fetchArmoryProfile: apis.fetchArmoryProfile,
	fetchRaidProgress: vi.fn().mockResolvedValue(null)
}));
vi.mock('../characterRuns', () => ({ fetchCharacterRuns: apis.fetchCharacterRuns }));

import { characterKeyFrom, loadCharacterProfile } from '../characterProfile';

const key = { region: 'eu', realm: 'tarren-mill', name: 'thrall' };
const now = new Date('2026-12-07T12:00:00Z');
const armory = { name: 'Thrall', equipped: [] };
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
	apis.fetchArmoryProfile.mockResolvedValue(armory);
	apis.fetchCharacterRuns.mockResolvedValue({
		name: 'Thrall',
		className: 'Mage',
		score: 2600,
		runs: []
	});
});

describe('characterKeyFrom', () => {
	it('lowercases and slugs the URL parts', () => {
		expect(characterKeyFrom('EU', "Kel'Thuzad", 'Thrall')).toEqual({
			region: 'eu',
			realm: 'kelthuzad',
			name: 'thrall'
		});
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

	it('fetches and stores when the copy is old, with the old score as baseline', async () => {
		db.getCharacterSnapshot.mockResolvedValue(stored(45));
		const ranks = { overall: { world: 900, region: 300, realm: 12 }, spec: null };
		apis.fetchCharacterRuns.mockResolvedValue({ name: 'Thrall', score: 2600, runs: [], ranks });
		const profile = await loadCharacterProfile(key, { now });
		expect(profile?.data.score).toBe(2600);
		// Raider.IO's ranks come with the score, in the same request.
		expect(apis.fetchCharacterRuns).toHaveBeenCalledWith('eu', 'tarren-mill', 'thrall', {
			ranks: true
		});
		expect(profile?.data.ranks).toEqual(ranks);
		expect(db.saveCharacterSnapshot).toHaveBeenCalledWith(
			key,
			expect.objectContaining({ score: 2600 }),
			2600,
			{ score: 2500, fetchedAt: minutesAgo(45) },
			now
		);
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
		db.getCharacterSnapshot.mockResolvedValue(stored(45));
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
		apis.fetchCharacterRuns.mockResolvedValue(null);
		const profile = await loadCharacterProfile(key, { now });
		expect(profile?.data).toMatchObject({ score: 0, runs: [], hasMythicPlus: false });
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
		expect(profile?.week).toEqual({ gain: 43, since: '2026-12-01T20:00:00.000Z' });
		expect(profile?.history).toEqual([{ weekStart: '2026-12-02T04:00:00.000Z', score: 2533 }]);
	});
});
