import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchModel = vi.fn();
const fetchItemDb = vi.fn();
const fetchSeasonLoot = vi.fn();
const fetchTierSets = vi.fn();

vi.mock('../model', () => ({ fetchModel: () => fetchModel() }));
vi.mock('../itemDb', () => ({ fetchItemDb: () => fetchItemDb() }));
vi.mock('../season', () => ({ fetchSeasonLoot: () => fetchSeasonLoot() }));
vi.mock('../tier', () => ({ fetchTierSets: () => fetchTierSets() }));
vi.mock('$lib/clientLog', () => ({ logClientError: vi.fn() }));

const { loadGearingGameData, resetGearingGameDataForTests } = await import('../loadGameData');

beforeEach(() => {
	resetGearingGameDataForTests();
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

	it('keeps going without the optional catalogs and says so', async () => {
		fetchSeasonLoot.mockRejectedValueOnce(new Error('404'));
		const data = await loadGearingGameData();
		expect(data.seasonLoot).toBeNull();
		expect(data.warnings.some((w) => w.includes('Season loot'))).toBe(true);
	});
});
