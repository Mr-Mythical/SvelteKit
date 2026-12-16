import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	bonusIdsFromLink,
	primeItemIconNames,
	resetItemIconCacheForTests,
	resolveItemIconName,
	wowheadItemDataAttr,
	wowheadItemHref,
	wowheadItemRefFromPiece
} from '../wowhead';

describe('wowhead helpers', () => {
	it('parses compact item:id:bonus links', () => {
		expect(bonusIdsFromLink('item:237567:12804,12805')).toEqual([12804, 12805]);
		expect(bonusIdsFromLink('item:237567')).toEqual([]);
	});

	it('reads bonus IDs from a full in-game item link', () => {
		// itemID, enchant, 4 gems, suffix, unique, linkLevel 80, spec 253, modifiers, context 5, 4 bonus IDs.
		const link =
			'|cffa335ee|Hitem:212401::::::::80:253::5:4:10390:6652:1540:10255:::::|h[Test Item]|h|r';
		expect(bonusIdsFromLink(link)).toEqual([10390, 6652, 1540, 10255]);
		// A bonus ID under 64 must not be taken as the count.
		expect(bonusIdsFromLink('|Hitem:1::::::::80:::5:2:12:13|h[x]|h')).toEqual([12, 13]);
		expect(bonusIdsFromLink('|Hitem:12345::::::::80::::::::::|h[Helm]|h|r')).toEqual([]);
	});

	it('builds href and data-wowhead with bonus + ilvl', () => {
		const ref = wowheadItemRefFromPiece({
			itemId: 237567,
			link: 'item:237567:12804',
			ilvl: 276,
			name: 'Test Helm'
		});
		expect(ref).toMatchObject({ itemId: 237567, bonusIds: [12804], ilvl: 276 });
		expect(wowheadItemHref(ref!)).toContain('item=237567');
		expect(wowheadItemHref(ref!)).toContain('bonus=12804');
		expect(wowheadItemHref(ref!)).toContain('ilvl=276');
		expect(wowheadItemDataAttr(ref!)).toBe('item=237567&bonus=12804&ilvl=276');
	});
});

/** The shipped icon names the page loads once, before asking the server. */
const SHIPPED = { version: 1, icons: { '900010': 'inv_shipped_helm', '900011': 'bad name!' } };

/**
 * A fetch that answers the shipped icons file with `shipped` (or a 404 when
 * null) and every /api/gearing/item-icon request with `api`.
 */
function stubFetch(
	api: (url: string) => Response,
	shipped: object | null = { version: 1, icons: {} }
) {
	const apiCalls: string[] = [];
	const fetchMock = vi.fn(async (url: string) => {
		if (url.startsWith('/gearing/item-icons-v1.json')) {
			return shipped
				? new Response(JSON.stringify(shipped), { status: 200 })
				: new Response('missing', { status: 404 });
		}
		apiCalls.push(url);
		return api(url);
	});
	vi.stubGlobal('fetch', fetchMock);
	return { fetchMock, apiCalls };
}

describe('resolveItemIconName', () => {
	beforeEach(() => {
		resetItemIconCacheForTests();
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('caches icons and remembers items that have none', async () => {
		const { apiCalls } = stubFetch((url) =>
			url.includes('/900001')
				? new Response(JSON.stringify({ icon: 'inv_test_icon' }), { status: 200 })
				: new Response(JSON.stringify({ error: 'Icon not found' }), { status: 404 })
		);
		expect(await resolveItemIconName(900001)).toBe('inv_test_icon');
		expect(await resolveItemIconName(900001)).toBe('inv_test_icon');
		expect(await resolveItemIconName(900002)).toBeNull();
		expect(await resolveItemIconName(900002)).toBeNull();
		expect(apiCalls).toHaveLength(2);
	});

	it('asks again after a server error', async () => {
		const { apiCalls } = stubFetch(() => new Response('oops', { status: 502 }));
		expect(await resolveItemIconName(900003)).toBeNull();
		expect(await resolveItemIconName(900003)).toBeNull();
		expect(apiCalls).toHaveLength(2);
	});

	it('shares one request between callers that ask at the same time', async () => {
		const { apiCalls } = stubFetch(
			() => new Response(JSON.stringify({ icon: 'inv_shared' }), { status: 200 })
		);
		const [a, b] = await Promise.all([resolveItemIconName(900004), resolveItemIconName(900004)]);
		expect(a).toBe('inv_shared');
		expect(b).toBe('inv_shared');
		expect(apiCalls).toHaveLength(1);
	});

	it('uses the shipped icon names without asking the server, and loads them once', async () => {
		const { fetchMock, apiCalls } = stubFetch(
			() => new Response(JSON.stringify({ icon: 'inv_from_api' }), { status: 200 }),
			SHIPPED
		);
		expect(await resolveItemIconName(900010)).toBe('inv_shipped_helm');
		// Not a valid icon name in the file, so the server is asked.
		expect(await resolveItemIconName(900011)).toBe('inv_from_api');
		expect(await resolveItemIconName(900012)).toBe('inv_from_api');
		expect(apiCalls.map((url) => url.split('?')[0])).toEqual([
			'/api/gearing/item-icon/900011',
			'/api/gearing/item-icon/900012'
		]);
		const fileLoads = fetchMock.mock.calls.filter(([url]) => url.startsWith('/gearing/'));
		expect(fileLoads).toHaveLength(1);
	});

	it('falls back to the server when the shipped names cannot be loaded', async () => {
		const { apiCalls } = stubFetch(
			() => new Response(JSON.stringify({ icon: 'inv_from_api' }), { status: 200 }),
			null
		);
		expect(await resolveItemIconName(900010)).toBe('inv_from_api');
		expect(apiCalls).toHaveLength(1);
	});

	it('never sends an id that is not a positive whole number', async () => {
		const { fetchMock } = stubFetch(() => new Response('{}', { status: 200 }));
		for (const id of [0, -5, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
			expect(await resolveItemIconName(id)).toBeNull();
		}
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe('primeItemIconNames', () => {
	beforeEach(() => {
		resetItemIconCacheForTests();
	});

	it('keeps only whole positive ids with a plain icon name', () => {
		expect(
			primeItemIconNames({
				'900020': 'inv_ok',
				'0': 'inv_zero',
				'1.5': 'inv_fraction',
				'900021': 'has space',
				'900022': 42
			})
		).toBe(1);
	});
});
