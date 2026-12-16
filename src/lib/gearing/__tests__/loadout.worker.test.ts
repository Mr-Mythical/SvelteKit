import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	buildLoadoutSearchPlan,
	type LoadoutSearchPlan,
	type LoadoutSearchResult
} from '../loadout';
import { loadModelFromJson, type LoadedModel, type WebModelJson } from '../model';
import type { LoadoutWorkerRequest, LoadoutWorkerResponse } from '../loadoutWorkerTypes';
import type { CharacterState } from '../types';

const here = dirname(fileURLToPath(import.meta.url));
const modelPath = join(here, '../../../../static/gearing/model-v6.json');

let model: LoadedModel;
let plan: LoadoutSearchPlan;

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

type FakeSelf = {
	onmessage: ((event: { data: LoadoutWorkerRequest }) => Promise<void>) | null;
	postMessage: (msg: LoadoutWorkerResponse) => void;
};

let replies: LoadoutWorkerResponse[];
let fakeSelf: FakeSelf;

/** Load a fresh copy of the worker module against a stand-in `self`. */
async function startWorker(): Promise<(msg: LoadoutWorkerRequest) => Promise<void>> {
	vi.resetModules();
	await import('../loadout.worker');
	const handler = fakeSelf.onmessage!;
	await handler({ data: { type: 'init', id: 1, model } });
	return (msg) => handler({ data: msg });
}

function resultFor(id: number): LoadoutSearchResult {
	const reply = replies.find((r) => r.id === id && (r.type === 'result' || r.type === 'error'));
	if (!reply || reply.type !== 'result') throw new Error(`no result for search ${id}`);
	return reply.result;
}

beforeEach(() => {
	if (!model) {
		const raw = JSON.parse(readFileSync(modelPath, 'utf8')) as WebModelJson;
		model = loadModelFromJson(raw);
		const built = buildLoadoutSearchPlan(model, sampleState());
		if (!('ok' in built) || built.ok !== true) throw new Error('plan failed');
		plan = built;
	}
	replies = [];
	fakeSelf = { onmessage: null, postMessage: (msg) => replies.push(msg) };
	vi.stubGlobal('self', fakeSelf);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('loadout worker control messages', () => {
	it('ignores a stop that arrives after its shard finished, so the next search runs in full', async () => {
		const send = await startWorker();
		await send({ type: 'searchPlan', id: 2, plan });
		expect(resultFor(2).stopped).toBeUndefined();

		// Stop pressed while slower shards on other workers were still running.
		await send({ type: 'control', action: 'stop' });

		await send({ type: 'searchPlan', id: 3, plan });
		const next = resultFor(3);
		expect(next.stopped).toBeUndefined();
		expect(next.combinationsChecked).toBe(resultFor(2).combinationsChecked);
		expect(next.combinationsChecked).toBeGreaterThan(0);
	});

	it('applies a stop posted right after the search plan', async () => {
		const send = await startWorker();
		// Yield after every leaf so the stop lands while the search is running.
		const running = send({ type: 'searchPlan', id: 4, plan, opts: { progressEvery: 1 } });
		void send({ type: 'control', action: 'stop' });
		await running;
		const result = resultFor(4);
		expect(plan.total).toBeGreaterThan(1);
		expect(result.stopped).toBe(true);
		expect(result.combinationsChecked).toBeLessThan(plan.total);
	});
});
