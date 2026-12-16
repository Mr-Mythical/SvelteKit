import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchModel = vi.fn();
const fetchItemDb = vi.fn();
const fetchSeasonLoot = vi.fn();
const fetchTierSets = vi.fn();

vi.mock('../model', () => ({ fetchModel: () => fetchModel() }));
vi.mock('../itemDb', () => ({ fetchItemDb: () => fetchItemDb() }));
vi.mock('../season', () => ({ fetchSeasonLoot: () => fetchSeasonLoot() }));
vi.mock('../tier', () => ({ fetchTierSets: () => fetchTierSets() }));
const logClientError = vi.hoisted(() => vi.fn());
vi.mock('$lib/clientLog', () => ({ logClientError }));

const { loadGearingGameData, resetGearingGameDataForTests } = await import('../loadGameData');

beforeEach(() => {
	resetGearingGameDataForTests();
	logClientError.mockReset();
	fetchModel.mockReset().mockResolvedValue({ version: 'v6' });
	fetchItemDb.mockReset().mockResolvedValue({ version: 1, items: {} });
	fetchSeasonLoot.mockReset().mockResolvedValue({ version: 1, items: [] });
	fetchTierSets.mockReset().mockResolvedValue({ version: 1 });
});

describe('loadGearingGameData', () => {
	it('loads the game data once and shares it with later callers', async () => {
		const [a, b] = await Promise.all([loadGearingGameData(), loadGearingGameData()]);
		const c = await loadGearingGameData();
		expect(a).toBe(b);
		expect(c).toBe(a);
		expect(fetchModel).toHaveBeenCalledTimes(1);
		expect(fetchItemDb).toHaveBeenCalledTimes(1);
	});

	it('tries again after a failed load', async () => {
		fetchModel.mockRejectedValueOnce(new Error('offline'));
		await expect(loadGearingGameData()).rejects.toThrow('offline');
		const data = await loadGearingGameData();
		expect(data.model).toEqual({ version: 'v6' });
		expect(fetchModel).toHaveBeenCalledTimes(2);
	});

	it('keeps going without season loot, logs it and leaves the notice to the page', async () => {
		fetchSeasonLoot.mockRejectedValueOnce(new Error('404'));
		const data = await loadGearingGameData();
		expect(data.seasonLoot).toBeNull();
		// The pages that use season loot show their own notice for it.
		expect(data.warnings).toEqual([]);
		expect(logClientError).toHaveBeenCalledWith(
			'gearing/loadGameData',
			'season loot failed',
			expect.any(Error)
		);
	});

	it('says so when the tier set data fails', async () => {
		fetchTierSets.mockRejectedValueOnce(new Error('404'));
		const data = await loadGearingGameData();
		expect(data.tierSets).toBeNull();
		expect(data.warnings).toEqual([
			'Tier set data failed to load. 4-piece set enforcement is off until you refresh.'
		]);
	});
});
