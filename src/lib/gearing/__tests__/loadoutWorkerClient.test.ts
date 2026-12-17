import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	LoadoutSearchControl,
	searchBestBagLoadoutFromPlan,
	type LoadoutSearchResult
} from '../loadout';
import { loadModelFromJson, type LoadedModel, type WebModelJson } from '../model';
import type { LoadoutWorkerRequest, LoadoutWorkerResponse } from '../loadoutWorkerTypes';
import type { CharacterState } from '../types';

const here = dirname(fileURLToPath(import.meta.url));
const modelPath = join(here, '../../../../static/gearing/model-v6.json');

let model: LoadedModel;

function loadModel(): LoadedModel {
	const raw = JSON.parse(readFileSync(modelPath, 'utf8')) as WebModelJson;
	return loadModelFromJson(raw);
}

function sampleState(): CharacterState {
	return {
		profileKey: 'MID2_Mage_Frost',
		stats: { primary_stat: 2000, crit: 800, haste: 700, mastery: 900, versatility: 500 },
		equipped: [
			{
				key: 'eq:1',
				link: 'item:100',
				itemId: 100,
				slotId: 1,
				equipLoc: 'INVTYPE_HEAD',
				source: 'equipped',
				stats: { primary_stat: 100, crit: 20, haste: 20, mastery: 20, versatility: 20 }
			},
			{
				key: 'eq:16',
				link: 'item:116',
				itemId: 116,
				slotId: 16,
				equipLoc: 'INVTYPE_2HWEAPON',
				source: 'equipped',
				stats: { primary_stat: 300, crit: 40, haste: 40, mastery: 40, versatility: 40 }
			}
		],
		bags: [
			{
				key: 'bag:1',
				link: 'item:200',
				itemId: 200,
				equipLoc: 'INVTYPE_HEAD',
				source: 'bag',
				stats: { primary_stat: 180, crit: 40, haste: 40, mastery: 40, versatility: 40 }
			}
		],
		vault: []
	};
}

/** How the fake workers answer a searchPlan. */
let workerMode: 'fail' | 'hang' | 'run' = 'run';
let posted: LoadoutWorkerRequest[] = [];

/** Stand-in for the module Worker: answers init, and searchPlan per `workerMode`. */
class FakeWorker {
	onmessage: ((event: MessageEvent<LoadoutWorkerResponse>) => void) | null = null;
	onerror: (() => void) | null = null;

	postMessage(msg: LoadoutWorkerRequest): void {
		posted.push(msg);
		const reply = (data: LoadoutWorkerResponse) => {
			setTimeout(() => this.onmessage?.({ data } as MessageEvent<LoadoutWorkerResponse>), 0);
		};
		if (msg.type === 'init') {
			reply({ type: 'ready', id: msg.id });
		} else if (msg.type === 'searchPlan') {
			if (workerMode === 'fail') {
				reply({ type: 'error', id: msg.id, error: 'boom' });
			} else if (workerMode === 'run') {
				const result = searchBestBagLoadoutFromPlan(model, msg.plan, msg.opts);
				reply({ type: 'result', id: msg.id, result });
			}
		}
	}

	terminate(): void {}
}

async function loadClient() {
	vi.resetModules();
	return import('../loadoutWorkerClient');
}

beforeEach(() => {
	model ??= loadModel();
	workerMode = 'run';
	posted = [];
	vi.stubGlobal('Worker', FakeWorker);
	vi.stubGlobal('navigator', { hardwareConcurrency: 2 });
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('searchBestBagLoadoutAsync', () => {
	it('falls back to the main thread with a live control when a worker fails', async () => {
		const client = await loadClient();
		workerMode = 'fail';
		const control = new LoadoutSearchControl();
		const outcome = await client.searchBestBagLoadoutAsync(model, sampleState(), { control });
		expect(outcome.source).toBe('main');
		expect(control.stopped).toBe(false);
		expect(outcome.result.stopped).toBeUndefined();
		expect(outcome.result.combinationsChecked).toBeGreaterThan(0);
		expect(outcome.result.slotRows.find((r) => r.slotId === 1)?.chosen?.key).toBe('bag:1');
		expect(outcome.result.warnings[0]).toMatch(/fell back to main thread/);
		client.disposeLoadoutWorker();
	});

	it('rejects without a main-thread search when the pool is disposed mid-search', async () => {
		const client = await loadClient();
		workerMode = 'hang';
		const onProgress = vi.fn();
		const search = client.searchBestBagLoadoutAsync(model, sampleState(), { onProgress });
		await vi.waitFor(() => {
			expect(posted.some((m) => m.type === 'searchPlan')).toBe(true);
		});
		const callsBefore = onProgress.mock.calls.length;
		client.disposeLoadoutWorker();
		await expect(search).rejects.toBeInstanceOf(client.LoadoutWorkerDisposedError);
		// A fallback would have reported progress again from the main thread.
		expect(onProgress.mock.calls.length).toBe(callsBefore);
	});

	it("stops the caller's control when the pool is disposed mid-search", async () => {
		const client = await loadClient();
		workerMode = 'hang';
		const control = new LoadoutSearchControl();
		const search = client.searchBestBagLoadoutAsync(model, sampleState(), { control });
		await vi.waitFor(() => {
			expect(posted.some((m) => m.type === 'searchPlan')).toBe(true);
		});
		client.disposeLoadoutWorker();
		await expect(search).rejects.toBeInstanceOf(client.LoadoutWorkerDisposedError);
		// The /gearing page stays silent about failures once its control is stopped.
		expect(control.stopped).toBe(true);
	});

	it('stops a running main-thread fallback when the pool is disposed', async () => {
		const client = await loadClient();
		workerMode = 'fail';
		const control = new LoadoutSearchControl();
		// Paused with a yield after every leaf: the fallback parks at its first yield.
		control.pause();
		const onProgress = vi.fn();
		const search = client.searchBestBagLoadoutAsync(model, sampleState(), {
			control,
			onProgress,
			progressEvery: 1
		});
		const settled = vi.fn();
		search.then(settled, settled);
		await vi.waitFor(() => {
			expect(posted.filter((m) => m.type === 'searchPlan')).toHaveLength(2);
		});
		// Let the worker errors arrive and the fallback start (and park).
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(settled).not.toHaveBeenCalled();
		client.disposeLoadoutWorker();
		await expect(search).rejects.toBeInstanceOf(client.LoadoutWorkerDisposedError);
		expect(control.stopped).toBe(true);
	});

	it('stops a main-thread search when there are no workers and the pool is disposed', async () => {
		vi.stubGlobal('Worker', undefined);
		const client = await loadClient();
		const control = new LoadoutSearchControl();
		control.pause();
		const search = client.searchBestBagLoadoutAsync(model, sampleState(), {
			control,
			progressEvery: 1
		});
		const settled = vi.fn();
		search.then(settled, settled);
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(settled).not.toHaveBeenCalled();
		client.disposeLoadoutWorker();
		await expect(search).rejects.toBeInstanceOf(client.LoadoutWorkerDisposedError);
		expect(control.stopped).toBe(true);
	});

	it('leaves a finished search alone when the pool is disposed afterwards', async () => {
		const client = await loadClient();
		const control = new LoadoutSearchControl();
		const outcome = await client.searchBestBagLoadoutAsync(model, sampleState(), { control });
		client.disposeLoadoutWorker();
		expect(outcome.result.stopped).toBeUndefined();
		expect(control.stopped).toBe(false);
	});

	it('posts control messages only after every shard has its search plan', async () => {
		const client = await loadClient();
		const control = new LoadoutSearchControl();
		control.pause();
		const search = client.searchBestBagLoadoutAsync(model, sampleState(), { control });
		await vi.waitFor(() => {
			expect(posted.filter((m) => m.type === 'control')).toHaveLength(2);
		});
		const order = posted.filter((m) => m.type !== 'init').map((m) => m.type);
		expect(order).toEqual(['searchPlan', 'searchPlan', 'control', 'control']);
		control.resume();
		const outcome = await search;
		expect(outcome.source).toBe('worker');
		client.disposeLoadoutWorker();
	});

	it('matches the single-thread result across worker shards', async () => {
		const client = await loadClient();
		const outcome = await client.searchBestBagLoadoutAsync(model, sampleState());
		expect(outcome.source).toBe('worker');
		expect(outcome.result.slotRows.find((r) => r.slotId === 1)?.chosen?.key).toBe('bag:1');
		expect(outcome.result.delta).toBeGreaterThan(0);
		client.disposeLoadoutWorker();
	});
});

describe('mergeShardResults', () => {
	const shard = (over: Partial<LoadoutSearchResult>): LoadoutSearchResult => ({
		baseDps: 1000,
		bestDps: 1000,
		delta: 0,
		combinationsChecked: 0,
		combinationsCapped: false,
		slotRows: [],
		warnings: [],
		...over
	});
	const row = {
		slotId: 1,
		slotLabel: 'Head',
		chosen: null,
		equipped: null,
		isUpgrade: true
	};

	it('ignores shards that checked nothing even when real leaves score below base', async () => {
		const { mergeShardResults } = await loadClient();
		const merged = mergeShardResults([
			shard({}),
			shard({ bestDps: 900, combinationsChecked: 4, slotRows: [row] }),
			shard({})
		]);
		expect(merged.bestDps).toBe(900);
		expect(merged.delta).toBe(-100);
		expect(merged.slotRows).toHaveLength(1);
		expect(merged.combinationsChecked).toBe(4);
	});

	it('picks the best shard among those that checked something', async () => {
		const { mergeShardResults } = await loadClient();
		const merged = mergeShardResults([
			shard({ bestDps: 1100, combinationsChecked: 2, slotRows: [row] }),
			shard({ bestDps: 1200, combinationsChecked: 3, slotRows: [row, row] })
		]);
		expect(merged.bestDps).toBe(1200);
		expect(merged.slotRows).toHaveLength(2);
		expect(merged.combinationsChecked).toBe(5);
	});

	it('falls back to the first shard when no shard checked anything', async () => {
		const { mergeShardResults } = await loadClient();
		const merged = mergeShardResults([shard({ warnings: ['a'] }), shard({ warnings: ['b'] })]);
		expect(merged.bestDps).toBe(1000);
		expect(merged.warnings).toEqual(['a', 'b']);
	});
});
