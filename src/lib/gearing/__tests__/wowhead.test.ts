import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	bonusIdsFromLink,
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

describe('resolveItemIconName', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('caches icons and remembers items that have none', async () => {
		const fetchMock = vi.fn(async (url: string) =>
			url.includes('/900001')
				? new Response(JSON.stringify({ icon: 'inv_test_icon' }), { status: 200 })
				: new Response(JSON.stringify({ error: 'Icon not found' }), { status: 404 })
		);
		vi.stubGlobal('fetch', fetchMock);
		expect(await resolveItemIconName(900001)).toBe('inv_test_icon');
		expect(await resolveItemIconName(900001)).toBe('inv_test_icon');
		expect(await resolveItemIconName(900002)).toBeNull();
		expect(await resolveItemIconName(900002)).toBeNull();
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('asks again after a server error', async () => {
		const fetchMock = vi.fn(async () => new Response('oops', { status: 502 }));
		vi.stubGlobal('fetch', fetchMock);
		expect(await resolveItemIconName(900003)).toBeNull();
		expect(await resolveItemIconName(900003)).toBeNull();
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('shares one request between callers that ask at the same time', async () => {
		const fetchMock = vi.fn(
			async () => new Response(JSON.stringify({ icon: 'inv_shared' }), { status: 200 })
		);
		vi.stubGlobal('fetch', fetchMock);
		const [a, b] = await Promise.all([resolveItemIconName(900004), resolveItemIconName(900004)]);
		expect(a).toBe('inv_shared');
		expect(b).toBe('inv_shared');
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});
});
