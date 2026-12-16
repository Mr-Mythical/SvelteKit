import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dungeonCount, dungeons } from '$lib/types/dungeons';
import { emptyDungeonRuns, fetchRuns, fetchWowSummary } from '../characterData';

const fetchMock = vi.fn();

beforeEach(() => {
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

function run(index: number, level: number) {
	return {
		dungeon: dungeons[index].value,
		short_name: dungeons[index].short_name,
		mythic_level: level,
		par_time_ms: 1_800_000,
		num_keystone_upgrades: 2,
		score: 200
	};
}

describe('fetchRuns', () => {
	it('fills the rows of dungeons not run with those dungeons, unplayed and one-star', async () => {
		fetchMock.mockResolvedValue(new Response(JSON.stringify({ runs: [run(3, 12), run(0, 10)] })));

		const result = await fetchRuns('eu', 'test-realm', 'Testmage');

		expect(result.kind).toBe('ok');
		if (result.kind !== 'ok') return;
		expect(result.runs).toHaveLength(dungeonCount);
		expect(result.runs.slice(0, 2).map((r) => r.mythic_level)).toEqual([12, 10]);
		// Every season dungeon once, none blank.
		expect(new Set(result.runs.map((r) => r.dungeon))).toEqual(
			new Set(dungeons.map((d) => d.value))
		);
		for (const padded of result.runs.slice(2)) {
			expect(padded).toMatchObject({ mythic_level: 0, num_keystone_upgrades: 1, score: 0 });
			expect(padded.short_name).not.toBe('');
		}
	});

	it('reports a body that is not JSON as an error instead of throwing', async () => {
		fetchMock.mockResolvedValue(new Response('<html>error</html>', { status: 200 }));
		expect(await fetchRuns('eu', 'test-realm', 'Testmage')).toEqual({ kind: 'error', status: 200 });
	});

	it('reports no runs as empty', async () => {
		fetchMock.mockResolvedValue(new Response(JSON.stringify({ runs: [] })));
		expect(await fetchRuns('eu', 'test-realm', 'Testmage')).toEqual({ kind: 'empty' });
	});

	it('reports a network failure as status 0', async () => {
		fetchMock.mockRejectedValue(new TypeError('offline'));
		expect(await fetchRuns('eu', 'test-realm', 'Testmage')).toEqual({ kind: 'error', status: 0 });
	});
});

describe('fetchWowSummary', () => {
	it('reports a body that is not JSON as an error instead of throwing', async () => {
		fetchMock.mockResolvedValue(new Response('cut off {', { status: 200 }));
		expect(await fetchWowSummary('eu', 'test-realm', 'Testmage')).toEqual({
			kind: 'error',
			status: 200
		});
	});

	it('returns the summary', async () => {
		fetchMock.mockResolvedValue(new Response(JSON.stringify({ name: 'Testmage' })));
		expect(await fetchWowSummary('eu', 'test-realm', 'Testmage')).toEqual({
			kind: 'ok',
			summary: { name: 'Testmage' }
		});
	});
});

describe('emptyDungeonRuns', () => {
	it('starts from the season dungeons with one star, like a fresh calculator', () => {
		const rows = emptyDungeonRuns();
		expect(rows.map((r) => r.dungeon)).toEqual(dungeons.map((d) => d.value));
		expect(rows.every((r) => r.num_keystone_upgrades === 1 && r.mythic_level === 0)).toBe(true);
	});
});
