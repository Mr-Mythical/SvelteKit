import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Store = typeof import('../accountStore.svelte');

/** A fetch whose answers the test hands out one by one. */
function controlledFetch() {
	const waiting: ((body: unknown) => void)[] = [];
	const fetchMock = vi.fn(
		() =>
			new Promise<Response>((resolve) => {
				waiting.push((body) => resolve(new Response(JSON.stringify(body), { status: 200 })));
			})
	);
	return {
		fetchMock,
		answer(index: number, body: unknown) {
			waiting[index](body);
		}
	};
}

const summary = (teams: string[]) => ({ teams }) as never;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

let store: Store;
let net: ReturnType<typeof controlledFetch>;

beforeEach(async () => {
	vi.resetModules();
	net = controlledFetch();
	vi.stubGlobal('fetch', net.fetchMock);
	store = await import('../accountStore.svelte');
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('loadAccount', () => {
	it('loads once and serves the fresh copy after that', async () => {
		const first = store.loadAccount();
		expect(store.account.status).toBe('loading');
		net.answer(0, summary(['a']));
		await first;
		expect(store.account.summary).toEqual({ teams: ['a'] });
		expect(store.account.status).toBe('ready');

		await store.loadAccount();
		expect(net.fetchMock).toHaveBeenCalledTimes(1);
	});

	it('shares a request already on its way', async () => {
		const a = store.loadAccount();
		const b = store.loadAccount();
		expect(net.fetchMock).toHaveBeenCalledTimes(1);
		net.answer(0, summary(['a']));
		await Promise.all([a, b]);
	});

	it('fetches again when the account changes while a request is out', async () => {
		const first = store.loadAccount();
		store.accountChanged();
		const second = store.loadAccount();

		// The first answer predates the change and is dropped.
		net.answer(0, summary(['before']));
		await settle();
		expect(store.account.summary).toBeNull();
		expect(store.account.status).toBe('loading');
		expect(net.fetchMock).toHaveBeenCalledTimes(2);

		net.answer(1, summary(['before', 'saved']));
		await Promise.all([first, second]);
		expect(net.fetchMock).toHaveBeenCalledTimes(2);
		expect(store.account.summary).toEqual({ teams: ['before', 'saved'] });
		expect(store.account.status).toBe('ready');
	});

	it('does not let an old answer mark the data fresh after a change', async () => {
		const first = store.loadAccount();
		net.answer(0, summary(['a']));
		await first;

		const second = store.loadAccount(true);
		store.accountChanged();
		net.answer(1, summary(['a']));
		await second;
		await settle();

		// The change still makes the next load fetch.
		const third = store.loadAccount();
		expect(net.fetchMock).toHaveBeenCalledTimes(3);
		net.answer(2, summary(['a', 'b']));
		await third;
		expect(store.account.summary).toEqual({ teams: ['a', 'b'] });
	});

	it('runs a fresh request when forced while one is out', async () => {
		const first = store.loadAccount();
		const forced = store.loadAccount(true);
		net.answer(0, summary(['old']));
		await first;
		await settle();
		expect(net.fetchMock).toHaveBeenCalledTimes(2);
		net.answer(1, summary(['new']));
		await forced;
		expect(store.account.summary).toEqual({ teams: ['new'] });
	});

	it('keeps the account forgotten when an answer arrives after sign-out', async () => {
		const first = store.loadAccount();
		store.forgetAccount();
		net.answer(0, summary(['someone']));
		await first;
		await settle();
		expect(store.account.summary).toBeNull();
		expect(store.account.status).toBe('idle');
		expect(net.fetchMock).toHaveBeenCalledTimes(1);
	});

	it('shows an error only when there is nothing to show', async () => {
		net.fetchMock.mockImplementationOnce(() => Promise.resolve(new Response('', { status: 500 })));
		await store.loadAccount();
		expect(store.account.status).toBe('error');
	});
});
