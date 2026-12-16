import { describe, expect, it } from 'vitest';
import { readCollectorDungeons } from '../playerCollection';

describe('readCollectorDungeons', () => {
	it('reads the kept dungeon list of the realm being crawled', () => {
		expect(
			readCollectorDungeons({ ids: [1, 2], board: 3, dungeons: { realmId: 11, ids: [501, 502] } })
		).toEqual({ realmId: 11, ids: [501, 502] });
		// A realm with no leaderboards is kept as an empty list, not read again.
		expect(
			readCollectorDungeons({ ids: [1], board: 0, dungeons: { realmId: 11, ids: [] } })
		).toEqual({ realmId: 11, ids: [] });
	});

	it('reads rows written before the list was kept as no list', () => {
		expect(readCollectorDungeons({ ids: [1, 2], board: 3 })).toBeNull();
		expect(readCollectorDungeons({ ids: [1, 2], board: 3, dungeons: null })).toBeNull();
		// The oldest rows hold the bare array of realm ids.
		expect(readCollectorDungeons([5, 6])).toBeNull();
		expect(readCollectorDungeons(null)).toBeNull();
	});

	it('ignores a list of the wrong shape, so it is read again from Blizzard', () => {
		expect(readCollectorDungeons({ dungeons: { realmId: '11', ids: [1] } })).toBeNull();
		expect(readCollectorDungeons({ dungeons: { realmId: 1.5, ids: [1] } })).toBeNull();
		expect(readCollectorDungeons({ dungeons: { realmId: 11, ids: 'x' } })).toBeNull();
		expect(readCollectorDungeons({ dungeons: { realmId: 11, ids: [1, 'x'] } })).toBeNull();
		expect(readCollectorDungeons({ dungeons: [11] })).toBeNull();
	});
});
