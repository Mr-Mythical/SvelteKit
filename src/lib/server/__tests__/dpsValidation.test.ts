import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The request in progress, as getRequestEvent() reports it; null outside one. */
const request = vi.hoisted(() => ({ locals: null as object | null }));
vi.mock('$app/server', () => ({
	getRequestEvent: () => {
		if (!request.locals) throw new Error('no request');
		return { locals: request.locals };
	}
}));

import { formatProfileKey } from '$lib/gearing/specs';
import { loadDpsValidation, specsForDisplay } from '$lib/server/dpsValidation';
import { memoryCacheDelete } from '$lib/server/memoryCache';
import { parseValidationLua } from '$lib/server/parseValidationLua';

describe('parseValidationLua', () => {
	it('parses overall and by_spec from ValidationData.lua shape', () => {
		const lua = `-- Auto-generated
local V = {}
V.has_data = true
V.run_id = "validate-test"
V.checked_label = "2026-07-21 00:09"
V.overall = {
  upgrade_picks_pct = 97.3,
  upgrade_size_error_pct = 0.236,
  dps_read_error_pct = 0.24,
  scored_pairs = 337,
  spec_count = 50,
}
V.by_spec = {
  ["MID1_Mage_Frost"] = {
    upgrade_picks_pct = 100,
    upgrade_size_error_pct = 0.707,
    dps_read_error_pct = 0.34,
    n_scored_pairs = 7,
    n_tie_pairs = 1,
  },
}
_G.MrMythicalValidationExport = V
`;
		const fields = parseValidationLua(lua);
		expect(fields.has_data).toBe(true);
		expect(fields.run_id).toBe('validate-test');
		expect(fields.overall).toMatchObject({
			upgrade_picks_pct: 97.3,
			scored_pairs: 337
		});
		expect((fields.by_spec as Record<string, unknown>)['MID1_Mage_Frost']).toMatchObject({
			upgrade_picks_pct: 100,
			n_tie_pairs: 1
		});
	});
});

describe('formatProfileKey', () => {
	it('formats multi-word classes and hero talents', () => {
		expect(formatProfileKey("MID1_Death_Knight_Unholy_San'layn")).toMatchObject({
			className: 'Death Knight',
			specName: 'Unholy',
			heroTalent: "San'layn",
			label: "Death Knight Unholy (San'layn)"
		});
		expect(formatProfileKey('MID1_Mage_Frost')).toMatchObject({
			className: 'Mage',
			specName: 'Frost',
			heroTalent: null,
			label: 'Mage Frost'
		});
	});
});

describe('specsForDisplay', () => {
	it('keeps two-word specs whole, with and without a hero talent', () => {
		const row = {
			upgrade_picks_pct: 100,
			upgrade_size_error_pct: 0.5,
			dps_read_error_pct: 0.3,
			n_scored_pairs: 5,
			n_tie_pairs: 0
		};
		const specs = specsForDisplay({
			has_data: true,
			run_id: 'r',
			checked_at: '',
			checked_label: '',
			status: 'validated',
			is_full_run: true,
			is_current: true,
			overall: {
				upgrade_picks_pct: 100,
				upgrade_size_error_pct: 0.5,
				dps_read_error_pct: 0.3,
				scored_pairs: 10,
				spec_count: 2
			},
			by_spec: {
				MID2_Hunter_Beast_Mastery_Pack_Leader: row,
				MID2_Hunter_Beast_Mastery: row
			}
		});
		expect(specs.map((s) => s.label)).toEqual([
			'Hunter Beast Mastery',
			'Hunter Beast Mastery (Pack Leader)'
		]);
		expect(specs[1]).toMatchObject({ specName: 'Beast Mastery', heroTalent: 'Pack Leader' });
	});
});

const GOOD_LUA = `local V = {}
V.has_data = true
V.run_id = "validate-test"
V.overall = { upgrade_picks_pct = 97.3, scored_pairs = 337, spec_count = 1 }
V.by_spec = { ["MID2_Mage_Frost"] = { upgrade_picks_pct = 100, n_scored_pairs = 7 } }
_G.MrMythicalValidationExport = V
`;

const NO_DATA_LUA = GOOD_LUA.replace('V.has_data = true', 'V.has_data = false');

/** A stand-in for Cloudflare's Cache API: a Map plus call records. */
function fakePlatform() {
	const store = new Map<string, string>();
	const put = vi.fn(async (req: Request, res: Response) => {
		store.set(req.url, await res.text());
	});
	const match = vi.fn(async (req: Request) => {
		const body = store.get(req.url);
		return body == null ? undefined : new Response(body, { status: 200 });
	});
	const del = vi.fn(async (req: Request) => store.delete(req.url));
	const waitUntil = vi.fn();
	const platform = {
		caches: { default: { put, match, delete: del } },
		context: { waitUntil }
	} as unknown as App.Platform;
	return { platform, store, put, match, del, waitUntil };
}

describe('loadDpsValidation', () => {
	beforeEach(() => {
		memoryCacheDelete('dps-validation:export');
		vi.spyOn(console, 'warn').mockImplementation(() => {});
	});
	afterEach(() => {
		request.locals = null;
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('loads, caches at the edge after parsing, and answers later calls from memory', async () => {
		const fetchMock = vi.fn(async () => new Response(GOOD_LUA, { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);
		const edge = fakePlatform();
		const first = await loadDpsValidation(edge.platform);
		expect(first?.run_id).toBe('validate-test');
		expect(edge.put).toHaveBeenCalledTimes(1);
		expect(edge.waitUntil).toHaveBeenCalledTimes(1);
		// The GitHub request carries an abort signal, so a hung GitHub cannot stall the page.
		const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
		expect(init.signal).toBeInstanceOf(AbortSignal);
		expect((await loadDpsValidation(edge.platform))?.run_id).toBe('validate-test');
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('shares one GitHub request between concurrent cold calls', async () => {
		const fetchMock = vi.fn(async () => new Response(GOOD_LUA, { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);
		const [a, b] = await Promise.all([loadDpsValidation(), loadDpsValidation()]);
		expect(a?.run_id).toBe('validate-test');
		expect(b).toBe(a);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("does not let a second request wait on the first request's GitHub fetch", async () => {
		// The first visitor's fetch never answers, as when that visitor goes away
		// and Workers cancels the fetch with it.
		const fetchMock = vi.fn((): Promise<Response> => new Promise<Response>(() => {}));
		vi.stubGlobal('fetch', fetchMock);
		request.locals = {};
		void loadDpsValidation();
		expect(fetchMock).toHaveBeenCalledTimes(1);

		// A different request starts its own load instead of joining the stuck one.
		request.locals = {};
		fetchMock.mockImplementation(async () => new Response(GOOD_LUA, { status: 200 }));
		expect((await loadDpsValidation())?.run_id).toBe('validate-test');
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('shares one GitHub request between concurrent calls of the same request', async () => {
		const fetchMock = vi.fn(async () => new Response(GOOD_LUA, { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);
		request.locals = {};
		const [a, b] = await Promise.all([loadDpsValidation(), loadDpsValidation()]);
		expect(b).toBe(a);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('remembers a GitHub failure for a few minutes instead of asking on every view', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		try {
			const fetchMock = vi.fn(async () => new Response('down', { status: 503 }));
			vi.stubGlobal('fetch', fetchMock);
			expect(await loadDpsValidation()).toBeNull();
			expect(await loadDpsValidation()).toBeNull();
			expect(fetchMock).toHaveBeenCalledTimes(1);
			expect(console.warn).toHaveBeenCalled();
			vi.setSystemTime(Date.now() + 6 * 60_000);
			fetchMock.mockImplementation(async () => new Response(GOOD_LUA, { status: 200 }));
			expect((await loadDpsValidation())?.run_id).toBe('validate-test');
			expect(fetchMock).toHaveBeenCalledTimes(2);
		} finally {
			vi.useRealTimers();
		}
	});

	it('remembers a network error or timeout the same way', async () => {
		const fetchMock = vi.fn(async () => {
			throw new DOMException('The operation was aborted.', 'AbortError');
		});
		vi.stubGlobal('fetch', fetchMock);
		expect(await loadDpsValidation()).toBeNull();
		expect(await loadDpsValidation()).toBeNull();
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('keeps a no-data export without parsing it again on every view', async () => {
		const fetchMock = vi.fn(async () => new Response(NO_DATA_LUA, { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);
		const edge = fakePlatform();
		expect(await loadDpsValidation(edge.platform)).toBeNull();
		expect(await loadDpsValidation(edge.platform)).toBeNull();
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(edge.match).toHaveBeenCalledTimes(1);
	});

	it('does not keep a file that fails to parse at the edge', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('V.overall = 1', { status: 200 }))
		);
		const edge = fakePlatform();
		expect(await loadDpsValidation(edge.platform)).toBeNull();
		expect(edge.put).not.toHaveBeenCalled();
	});

	it('survives a cache write that fails', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response(GOOD_LUA, { status: 200 }))
		);
		const edge = fakePlatform();
		edge.put.mockImplementation(async () => {
			throw new Error('quota');
		});
		expect((await loadDpsValidation(edge.platform))?.run_id).toBe('validate-test');
		// The promise handed to waitUntil must not reject.
		await expect(edge.waitUntil.mock.calls[0]![0]).resolves.toBeUndefined();
	});
});
