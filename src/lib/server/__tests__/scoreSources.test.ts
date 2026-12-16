import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/auth/blizzardTokenCache', () => ({
	getOrRefreshBlizzardAccessToken: vi.fn(async () => 'token')
}));

import {
	blizzardScoreSource,
	fetchWithRateLimit,
	fetchWithTimeout,
	MAX_RETRY_WAIT_MS
} from '../scoreSources';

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
