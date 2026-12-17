import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

vi.mock('$app/environment', () => ({ browser: true, dev: true, building: false, version: 'test' }));

const fetchMock = vi.fn();

function answer(body: Record<string, unknown>, status = 200): Response {
	return new Response(JSON.stringify(body), { status });
}

const roster = {
	characters: [
		{
			characterName: 'Testmage',
			realm: 'test-realm',
			realmName: 'Test Realm',
			region: 'eu',
			level: 90,
			className: 'Mage',
			raceName: 'Human',
			faction: 'ALLIANCE'
		}
	],
	hasScope: true,
	hasAccount: true,
	needsReauth: false,
	stale: false
};

async function freshStore() {
	vi.resetModules();
	return (await import('../myWowCharacters')).myWowCharacters;
}

beforeEach(() => {
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('myWowCharacters', () => {
	it('loads the roster', async () => {
		const store = await freshStore();
		fetchMock.mockResolvedValue(answer(roster));
		await store.init();
		expect(get(store)).toMatchObject({ loaded: true, error: false, hasAccount: true });
		expect(get(store).characters).toHaveLength(1);
	});

	it('marks a failed load as an error instead of "no account linked"', async () => {
		const store = await freshStore();
		fetchMock.mockResolvedValue(answer({ message: 'Internal Error' }, 500));
		await store.init();
		expect(get(store)).toMatchObject({ loaded: true, error: true });
	});

	it('tries a failed first load again on the next init', async () => {
		const store = await freshStore();
		fetchMock.mockRejectedValueOnce(new TypeError('offline'));
		await store.init();
		expect(get(store).error).toBe(true);

		fetchMock.mockResolvedValue(answer(roster));
		await store.init();
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(get(store)).toMatchObject({ error: false, hasAccount: true });

		// A good load is shared, not repeated.
		await store.init();
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('resolves a refresh that reached Battle.net', async () => {
		const store = await freshStore();
		fetchMock.mockResolvedValue(answer(roster));
		await expect(store.refresh()).resolves.toBeUndefined();
		expect(fetchMock).toHaveBeenCalledWith('/api/my-wow-characters?refresh=1');
	});

	it('rejects a refresh that failed, keeping the roster it had', async () => {
		const store = await freshStore();
		fetchMock.mockResolvedValueOnce(answer(roster));
		await store.init();

		fetchMock.mockResolvedValueOnce(answer({ message: 'Internal Error' }, 500));
		await expect(store.refresh()).rejects.toThrow('Could not load your characters');
		expect(get(store).characters).toHaveLength(1);
		expect(get(store).error).toBe(true);
	});

	it('rejects a refresh where Battle.net did not answer and the saved roster is shown', async () => {
		const store = await freshStore();
		fetchMock.mockResolvedValue(answer({ ...roster, stale: true }));
		await expect(store.refresh()).rejects.toThrow('Showing your saved roster');
		expect(get(store)).toMatchObject({ stale: true, error: false });
	});

	it('rejects a refresh that needs a new Battle.net sign-in', async () => {
		const store = await freshStore();
		fetchMock.mockResolvedValue(answer({ ...roster, needsReauth: true, stale: true }));
		await expect(store.refresh()).rejects.toThrow(
			'Sign in to Battle.net again to refresh your characters.'
		);
		expect(get(store).needsReauth).toBe(true);
	});

	it('asks for the WoW profile scope when the sign-in lacks it and nothing is listed', async () => {
		const store = await freshStore();
		fetchMock.mockResolvedValue(
			answer({ ...roster, characters: [], hasScope: false, needsReauth: true, stale: true })
		);
		await expect(store.refresh()).rejects.toThrow('allow access to your WoW profile');
		expect(get(store)).toMatchObject({ hasScope: false, needsReauth: true });
	});
});
