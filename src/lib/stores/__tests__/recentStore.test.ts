import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

vi.mock('$app/environment', () => ({ browser: true }));

import {
	apiRecentBackend,
	classifyStatus,
	createRecentStore,
	localStorageRecentBackend
} from '../recentStore';
import { RECENT_CHARACTERS_MAX } from '$lib/recentLimits';

interface Item {
	id: string;
}

const KEY = 'recentTest';

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'Content-Type': 'application/json' }
	});
}

function makeStore() {
	const api = apiRecentBackend<Item>('/api/recent-test', 'test/api');
	const local = localStorageRecentBackend<Item>({
		key: KEY,
		max: 3,
		identity: (item) => item.id,
		scope: 'test/local'
	});
	return createRecentStore(api, local);
}

const stored = () => JSON.parse(localStorage.getItem(KEY) ?? 'null');

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
	localStorage.clear();
	fetchMock = vi.fn();
	vi.stubGlobal('fetch', fetchMock);
	vi.spyOn(console, 'error').mockImplementation(() => {});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('classifyStatus', () => {
	it('falls back only for outages', () => {
		expect(classifyStatus(401).status).toBe('unauthorized');
		expect(classifyStatus(400).status).toBe('rejected');
		expect(classifyStatus(422).status).toBe('rejected');
		expect(classifyStatus(429).status).toBe('unavailable');
		expect(classifyStatus(500).status).toBe('unavailable');
		expect(classifyStatus(502).status).toBe('unavailable');
	});
});

describe('loading the list', () => {
	it('shows nothing to a signed-out visitor and removes a local copy left behind', async () => {
		localStorage.setItem(KEY, JSON.stringify([{ id: 'left-behind' }]));
		fetchMock.mockResolvedValue(json({ error: 'Unauthorized' }, 401));
		const store = makeStore();

		expect(await store.init()).toBeNull();
		expect(get(store)).toEqual([]);
		expect(get(store.source)).toBeNull();
		expect(localStorage.getItem(KEY)).toBeNull();
	});

	it('uses the local copy while the API is down', async () => {
		localStorage.setItem(KEY, JSON.stringify([{ id: 'a' }, { id: 'a' }, { id: 'b' }]));
		fetchMock.mockResolvedValue(json({ error: 'down' }, 503));
		const store = makeStore();

		expect(await store.init()).toBe('local-storage');
		expect(get(store)).toEqual([{ id: 'a' }, { id: 'b' }]);
		expect(get(store.source)).toBe('local-storage');
	});

	it('uses the local copy on a network error', async () => {
		localStorage.setItem(KEY, JSON.stringify([{ id: 'a' }]));
		fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
		const store = makeStore();

		expect(await store.init()).toBe('local-storage');
		expect(get(store)).toEqual([{ id: 'a' }]);
	});

	it('shows the API list and drops the outage copy once the API answers', async () => {
		localStorage.setItem(KEY, JSON.stringify([{ id: 'old' }]));
		fetchMock.mockResolvedValue(json([{ id: 'x' }]));
		const store = makeStore();

		expect(await store.init()).toBe('api');
		expect(get(store)).toEqual([{ id: 'x' }]);
		expect(get(store.source)).toBe('api');
		expect(localStorage.getItem(KEY)).toBeNull();
	});

	it('does not throw when the browser blocks storage', async () => {
		vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
			throw new DOMException('blocked', 'SecurityError');
		});
		fetchMock.mockResolvedValue(json({}, 500));
		const store = makeStore();

		await expect(store.init()).resolves.toBe('local-storage');
		expect(get(store)).toEqual([]);
	});
});

describe('a refused load', () => {
	it('keeps the list on screen and writes nothing', async () => {
		fetchMock.mockResolvedValueOnce(json([{ id: 'kept' }]));
		const store = makeStore();
		await store.init();

		fetchMock.mockResolvedValueOnce(json({ error: 'Forbidden' }, 403));
		expect(await store.init()).toBeNull();
		expect(get(store)).toEqual([{ id: 'kept' }]);
		expect(get(store.source)).toBe('api');
		expect(localStorage.getItem(KEY)).toBeNull();
	});
});

describe('blocked site data', () => {
	it('loads and adds without throwing when reading localStorage itself throws', async () => {
		const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
		Object.defineProperty(globalThis, 'localStorage', {
			configurable: true,
			get() {
				throw new DOMException('blocked', 'SecurityError');
			}
		});
		try {
			fetchMock.mockResolvedValue(json({}, 503));
			const store = makeStore();
			await expect(store.init()).resolves.toBeNull();
			await expect(store.add({ id: 'a' })).resolves.toEqual({ status: 'unavailable' });
			expect(() => store.clear()).not.toThrow();
			expect(get(store)).toEqual([]);
		} finally {
			Object.defineProperty(globalThis, 'localStorage', original!);
		}
	});
});

describe('adding to the list', () => {
	it('reloads from the API after a successful add', async () => {
		fetchMock
			.mockResolvedValueOnce(new Response(null, { status: 201 }))
			.mockResolvedValueOnce(json([{ id: 'new' }]));
		const store = makeStore();

		await store.add({ id: 'new' });
		expect(get(store)).toEqual([{ id: 'new' }]);
		expect(localStorage.getItem(KEY)).toBeNull();
	});

	it('writes nothing locally for a signed-out visitor', async () => {
		fetchMock.mockResolvedValue(json({}, 401));
		const store = makeStore();

		expect(await store.add({ id: 'a' })).toEqual({ status: 'unauthorized' });
		expect(localStorage.getItem(KEY)).toBeNull();
		expect(get(store)).toEqual([]);
	});

	it('writes nothing locally and keeps the list when the server refuses the item', async () => {
		fetchMock.mockResolvedValueOnce(json([{ id: 'kept' }]));
		const store = makeStore();
		await store.init();

		fetchMock.mockResolvedValueOnce(json({ error: 'Only endgame characters can be saved' }, 422));
		// The server's reason comes back, so the page can say why.
		expect(await store.add({ id: 'low-level' })).toEqual({
			status: 'rejected',
			message: 'Only endgame characters can be saved'
		});

		expect(localStorage.getItem(KEY)).toBeNull();
		expect(get(store)).toEqual([{ id: 'kept' }]);
		expect(get(store.source)).toBe('api');
		expect(console.error).not.toHaveBeenCalled();
	});

	it('answers a refusal without a reason when the server gave none', async () => {
		fetchMock.mockResolvedValueOnce(new Response('bad', { status: 400 }));
		const store = makeStore();
		expect(await store.add({ id: 'x' })).toEqual({ status: 'rejected' });
	});

	it('says the add was saved by the API, or kept locally during an outage', async () => {
		fetchMock
			.mockResolvedValueOnce(new Response(null, { status: 201 }))
			.mockResolvedValueOnce(json([{ id: 'new' }]));
		const store = makeStore();
		expect(await store.add({ id: 'new' })).toEqual({ status: 'ok' });

		fetchMock.mockResolvedValue(json({}, 503));
		expect(await store.add({ id: 'later' })).toEqual({ status: 'unavailable' });
		expect(stored()[0]).toEqual({ id: 'later' });
	});

	it('keeps the item locally while the API is down, newest first and capped', async () => {
		fetchMock.mockResolvedValue(json({}, 500));
		const store = makeStore();

		for (const id of ['a', 'b', 'c', 'd', 'b']) await store.add({ id });
		expect(stored()).toEqual([{ id: 'b' }, { id: 'd' }, { id: 'c' }]);
		expect(get(store)).toEqual(stored());
		expect(get(store.source)).toBe('local-storage');
	});

	it('builds on the API list on screen when an add hits an outage', async () => {
		fetchMock.mockResolvedValueOnce(json([{ id: 'a' }, { id: 'b' }, { id: 'c' }]));
		const store = makeStore();
		await store.init();
		expect(localStorage.getItem(KEY)).toBeNull();

		fetchMock.mockResolvedValueOnce(json({}, 503));
		await store.add({ id: 'b' });

		// Newest first, one per identity, capped at the local maximum of 3.
		expect(get(store)).toEqual([{ id: 'b' }, { id: 'a' }, { id: 'c' }]);
		expect(stored()).toEqual(get(store));
		expect(get(store.source)).toBe('local-storage');

		fetchMock.mockResolvedValueOnce(json({}, 503));
		await store.add({ id: 'd' });
		expect(get(store)).toEqual([{ id: 'd' }, { id: 'b' }, { id: 'a' }]);
	});

	it('does not throw when storage is blocked during an outage', async () => {
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new DOMException('blocked', 'SecurityError');
		});
		fetchMock.mockResolvedValue(json({}, 500));
		const store = makeStore();

		await expect(store.add({ id: 'a' })).resolves.toEqual({ status: 'unavailable' });
	});
});

describe('overlapping requests', () => {
	it('keeps the newest list when an older load answers last', async () => {
		let answerFirst!: (response: Response) => void;
		fetchMock
			.mockImplementationOnce(() => new Promise<Response>((resolve) => (answerFirst = resolve)))
			.mockResolvedValueOnce(json([{ id: 'b' }, { id: 'a' }]));
		const store = makeStore();

		const first = store.init();
		const second = store.init();
		await second;
		expect(get(store)).toEqual([{ id: 'b' }, { id: 'a' }]);
		expect(get(store.loading)).toBe(true);

		answerFirst(json([{ id: 'a' }]));
		await first;
		expect(get(store)).toEqual([{ id: 'b' }, { id: 'a' }]);
		expect(get(store.loading)).toBe(false);
	});
});

describe('clear', () => {
	it('empties the list and removes the local copy', async () => {
		fetchMock.mockResolvedValue(json({}, 500));
		const store = makeStore();
		await store.add({ id: 'a' });

		store.clear();
		expect(get(store)).toEqual([]);
		expect(get(store.source)).toBeNull();
		expect(localStorage.getItem(KEY)).toBeNull();
	});
});

describe('the real lists', () => {
	it('keep characters and reports under their own keys', async () => {
		const { recentCharacters } = await import('../recentCharacters');
		const { recentReports } = await import('../recentReports');
		fetchMock.mockResolvedValue(json({}, 503));

		await recentCharacters.add({ region: 'eu', realm: 'draenor', characterName: 'Testchar' });
		await recentCharacters.add({ region: 'EU', realm: 'Draenor', characterName: 'testchar' });
		await recentReports.addReport('AbC123', 'Raid night', undefined, { name: 'Someone' });

		expect(JSON.parse(localStorage.getItem('recentCharacters')!)).toHaveLength(1);
		expect(JSON.parse(localStorage.getItem('recentReports')!)[0].code).toBe('AbC123');
		expect(fetchMock).toHaveBeenCalledWith('/api/recent-reports', expect.anything());
		expect(RECENT_CHARACTERS_MAX).toBe(6);

		recentCharacters.clear();
		recentReports.clear();
		expect(localStorage.getItem('recentCharacters')).toBeNull();
		expect(localStorage.getItem('recentReports')).toBeNull();
	});

	it('stores a report with no owner under "Unknown"', async () => {
		const { recentReports } = await import('../recentReports');
		fetchMock.mockResolvedValue(json({}, 503));

		await recentReports.addReport('NoOwner1', 'Raid night', undefined, null);
		await recentReports.addReport('NoOwner2', 'Raid night', undefined, { name: '' });

		const kept = JSON.parse(localStorage.getItem('recentReports')!);
		expect(kept.map((report: { owner: unknown }) => report.owner)).toEqual([
			{ name: 'Unknown' },
			{ name: 'Unknown' }
		]);
		const posted = JSON.parse(String(fetchMock.mock.calls[0][1].body));
		expect(posted.owner).toEqual({ name: 'Unknown' });

		recentReports.clear();
		expect(localStorage.getItem('recentCharacters')).toBeNull();
		expect(localStorage.getItem('recentReports')).toBeNull();
	});
});
