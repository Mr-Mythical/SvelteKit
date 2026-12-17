import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/auth/blizzardTokenCache', () => ({
	getOrRefreshBlizzardAccessToken: vi.fn(async () => 'token')
}));

import {
	blizzardScoreSource,
	fetchWithRateLimit,
	fetchWithTimeout,
	MAX_RETRY_WAIT_MS,
	withAppTokenRetry
} from '../scoreSources';
import type { TokenGetter } from '$lib/auth/tokenCacheBase';

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

/** A fetch stand-in that honours the abort signal, as the real one does. */
function abortable(respond: (signal: AbortSignal) => Promise<Response>) {
	return vi.fn((_input: string, init?: RequestInit) => {
		const signal = init!.signal!;
		return new Promise<Response>((resolve, reject) => {
			signal.addEventListener('abort', () =>
				reject(new DOMException('The operation was aborted.', 'AbortError'))
			);
			respond(signal).then(resolve, reject);
		});
	});
}

describe('fetchWithTimeout', () => {
	it('passes the body through and reads it', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('{"ok":1}', { status: 200 }))
		);
		const response = await fetchWithTimeout('https://example.test/a', undefined, 1000);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ ok: 1 });
	});

	it('cuts off a body that stalls after the headers', async () => {
		vi.useFakeTimers();
		vi.stubGlobal(
			'fetch',
			abortable(async (signal) => {
				// Headers now, then one chunk and nothing more until aborted.
				const body = new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(new TextEncoder().encode('{"runs":['));
						signal.addEventListener('abort', () =>
							controller.error(new DOMException('aborted', 'AbortError'))
						);
					}
				});
				return new Response(body, { status: 200 });
			})
		);
		const response = await fetchWithTimeout('https://example.test/a', undefined, 1000);
		const reading = response.text();
		const outcome = expect(reading).rejects.toThrow();
		await vi.advanceTimersByTimeAsync(1000);
		await outcome;
	});
});

describe('fetchWithRateLimit', () => {
	it('hands back a 429 at once when Retry-After asks for longer than a page can wait', async () => {
		const fetchMock = vi.fn(
			async () => new Response('', { status: 429, headers: { 'retry-after': '60' } })
		);
		vi.stubGlobal('fetch', fetchMock);
		const response = await fetchWithRateLimit('https://example.test/a', undefined);
		expect(response.status).toBe(429);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('waits a short Retry-After, then tries again', async () => {
		vi.useFakeTimers();
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(new Response('', { status: 429, headers: { 'retry-after': '1' } }))
			.mockResolvedValueOnce(new Response('{}', { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);
		const pending = fetchWithRateLimit('https://example.test/a', undefined);
		await vi.advanceTimersByTimeAsync(999);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(1);
		expect((await pending).status).toBe(200);
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(MAX_RETRY_WAIT_MS).toBeGreaterThanOrEqual(1000);
	});

	it.each([429, 503])('drops the body of a %i it retries', async (status) => {
		vi.useFakeTimers();
		let cancelled = false;
		const busy = new Response(
			new ReadableStream({
				cancel() {
					cancelled = true;
				}
			}),
			{ status }
		);
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(busy)
			.mockResolvedValueOnce(new Response('{}', { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);
		const pending = fetchWithRateLimit('https://example.test/a', undefined);
		await vi.advanceTimersByTimeAsync(MAX_RETRY_WAIT_MS);
		expect((await pending).status).toBe(200);
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(cancelled).toBe(true);
	});

	it('does not retry after a timeout', async () => {
		vi.useFakeTimers();
		const fetchMock = abortable(() => new Promise<Response>(() => {}));
		vi.stubGlobal('fetch', fetchMock);
		const pending = fetchWithRateLimit('https://example.test/a', undefined, { timeoutMs: 500 });
		const outcome = expect(pending).rejects.toThrow();
		await vi.advanceTimersByTimeAsync(500 + MAX_RETRY_WAIT_MS * 3);
		await outcome;
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('retries a quick network error', async () => {
		vi.useFakeTimers();
		const fetchMock = vi
			.fn()
			.mockRejectedValueOnce(new TypeError('fetch failed'))
			.mockResolvedValueOnce(new Response('{}', { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);
		const pending = fetchWithRateLimit('https://example.test/a', undefined);
		await vi.advanceTimersByTimeAsync(MAX_RETRY_WAIT_MS);
		expect((await pending).status).toBe(200);
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});
});

describe('blizzardScoreSource', () => {
	it('looks the character up under the realm slug', async () => {
		const fetchMock = vi.fn(
			async (_url: string) =>
				new Response('{"current_mythic_rating":{"rating":2501.26}}', { status: 200 })
		);
		vi.stubGlobal('fetch', fetchMock);
		const lookup = await blizzardScoreSource.lookup('eu', "Example Realm's", 'Testchar');
		expect(lookup.result).toEqual({ score: 2501.3, source: 'blizzard' });
		expect(String(fetchMock.mock.calls[0][0])).toContain('/character/example-realms/testchar/');
	});
});

describe('blizzardScoreSource retries', () => {
	it('passes maxRetries on, so a caller that counts subrequests pays for one', async () => {
		vi.useFakeTimers();
		const fetchMock = vi.fn(async () => new Response('', { status: 503 }));
		vi.stubGlobal('fetch', fetchMock);
		const pending = blizzardScoreSource.lookup('eu', 'example-realm', 'Testchar', {
			maxRetries: 0
		});
		await vi.advanceTimersByTimeAsync(MAX_RETRY_WAIT_MS * 3);
		const lookup = await pending;
		expect(lookup.result).toBeNull();
		expect(lookup.attempts).toEqual([{ realm: 'example-realm', name: 'Testchar', status: 503 }]);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});
});

describe('withAppTokenRetry', () => {
	/** A token cache stand-in: invalidate() makes the next call hand out a new token. */
	function tokenCache(): TokenGetter & { invalidate: ReturnType<typeof vi.fn> } {
		let issued = 1;
		let cached: string | null = 'token-1';
		const getter = vi.fn(async () => {
			if (!cached) {
				issued += 1;
				cached = `token-${issued}`;
			}
			return cached;
		});
		return Object.assign(getter, {
			invalidate: vi.fn(() => {
				cached = null;
			})
		});
	}

	it('sends once when the token is accepted', async () => {
		const getToken = tokenCache();
		const send = vi.fn(async () => new Response('ok', { status: 200 }));
		const response = await withAppTokenRetry(getToken, send);
		expect(response.status).toBe(200);
		expect(send).toHaveBeenCalledTimes(1);
		expect(getToken.invalidate).not.toHaveBeenCalled();
	});

	it('drops the token after a 401 and sends once more with a new one', async () => {
		const getToken = tokenCache();
		let cancelled = false;
		const rejected = new Response(
			new ReadableStream({
				cancel() {
					cancelled = true;
				}
			}),
			{ status: 401 }
		);
		const send = vi
			.fn<(token: string) => Promise<Response>>()
			.mockResolvedValueOnce(rejected)
			.mockResolvedValueOnce(new Response('ok', { status: 200 }));
		const response = await withAppTokenRetry(getToken, send);
		expect(response.status).toBe(200);
		expect(send.mock.calls.map(([token]) => token)).toEqual(['token-1', 'token-2']);
		expect(getToken.invalidate).toHaveBeenCalledTimes(1);
		expect(cancelled).toBe(true);
	});

	it('hands back the second 401 rather than looping', async () => {
		const getToken = tokenCache();
		const send = vi.fn(async () => new Response('', { status: 401 }));
		const response = await withAppTokenRetry(getToken, send);
		expect(response.status).toBe(401);
		expect(send).toHaveBeenCalledTimes(2);
	});

	it('uses a token another request already replaced instead of dropping it again', async () => {
		const getToken = tokenCache();
		const send = vi
			.fn<(token: string) => Promise<Response>>()
			.mockImplementationOnce(async () => {
				// Another request saw a 401 meanwhile and fetched token-2.
				getToken.invalidate();
				await getToken();
				getToken.invalidate.mockClear();
				return new Response('', { status: 401 });
			})
			.mockResolvedValueOnce(new Response('ok', { status: 200 }));
		const response = await withAppTokenRetry(getToken, send);
		expect(response.status).toBe(200);
		expect(send.mock.calls.map(([token]) => token)).toEqual(['token-1', 'token-2']);
		expect(getToken.invalidate).not.toHaveBeenCalled();
	});
});
