import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tokens = vi.hoisted(() => {
	let current = 'token-1';
	let issued = 1;
	const getter = Object.assign(
		vi.fn(async () => current),
		{
			invalidate: vi.fn(() => {
				issued += 1;
				current = `token-${issued}`;
			}),
			reset: () => {
				issued = 1;
				current = 'token-1';
			}
		}
	);
	return getter;
});
vi.mock('$lib/auth/tokenCache', () => ({ getOrRefreshAccessToken: tokens }));

import {
	executeWclQuery,
	FIGHT_CACHE_S,
	handleWclFightRequest,
	parseFightRequestBody,
	WclQueryError,
	wclErrorToResponse
} from '../wclGraphQL';

const good = { fightID: 3, code: 'AbCdEf1234567890', startTime: 100, endTime: 5000 };

describe('parseFightRequestBody', () => {
	it('accepts a well-formed body', () => {
		expect(parseFightRequestBody(good)).toEqual(good);
	});

	it.each([
		['a fractional fight id', { fightID: 1.5 }],
		['a negative fight id', { fightID: -3 }],
		['a negative start', { startTime: -1 }],
		['an endless end', { endTime: Infinity }],
		['an end before the start', { startTime: 6000 }],
		['a code with other characters', { code: 'abc/../x' }],
		['an overlong code', { code: 'a'.repeat(33) }],
		['an empty code', { code: '' }]
	])('refuses %s', (_label, change) => {
		expect(parseFightRequestBody({ ...good, ...change })).toBeNull();
	});
});

describe('wclErrorToResponse', () => {
	it('passes a 429 and its Retry-After on, and answers 502 otherwise', async () => {
		const limited = wclErrorToResponse(
			new WclQueryError('WCL HTTP 429', 'http', 'Too Many Requests', 429, '30'),
			'Failed'
		);
		expect(limited.status).toBe(429);
		expect(limited.headers.get('retry-after')).toBe('30');
		const other = wclErrorToResponse(new WclQueryError('x', 'graphql'), 'Failed');
		expect(other.status).toBe(502);
		expect(await other.json()).toEqual({ error: 'Failed' });
	});

	it.each([
		'This report does not exist or is private.',
		'You do not have permission to view this report.'
	])('answers 404 when Warcraft Logs refuses the report: %s', async (message) => {
		const response = wclErrorToResponse(
			new WclQueryError('WCL returned GraphQL errors', 'graphql', [{ message }]),
			'Failed'
		);
		expect(response.status).toBe(404);
		expect(await response.json()).toEqual({ error: 'Report not found or private.' });
	});
});

describe('executeWclQuery', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		tokens.mockClear();
		tokens.invalidate.mockClear();
		tokens.reset();
	});

	it('gets a new token and tries once more after a 401', async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(new Response('unauthorized', { status: 401 }))
			.mockResolvedValueOnce(new Response('{"data":{"ok":1}}', { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);
		await expect(executeWclQuery('query {}', {})).resolves.toEqual({ ok: 1 });
		expect(tokens.invalidate).toHaveBeenCalledTimes(1);
		expect(fetchMock).toHaveBeenCalledTimes(2);
		const authOf = (call: number) =>
			(fetchMock.mock.calls[call][1] as RequestInit).headers as Record<string, string>;
		expect(authOf(0).Authorization).toBe('Bearer token-1');
		expect(authOf(1).Authorization).toBe('Bearer token-2');
	});

	it('gives up after the second 401', async () => {
		const fetchMock = vi.fn(async () => new Response('unauthorized', { status: 401 }));
		vi.stubGlobal('fetch', fetchMock);
		await expect(executeWclQuery('query {}', {})).rejects.toMatchObject({ status: 401 });
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});
});

describe('handleWclFightRequest', () => {
	const post = (body: unknown) =>
		new Request('http://localhost/api/cast-events', {
			method: 'POST',
			body: JSON.stringify(body),
			headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 Firefox/120.0' }
		});
	const options = {
		query: 'query {}',
		operation: 'api/cast-events',
		fetchErrorMessage: 'Failed to fetch',
		transform: (data: { ok: number }) => data
	};
	let warn: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	});
	afterEach(() => {
		warn.mockRestore();
		vi.unstubAllGlobals();
	});

	it('answers 400 for a bad body without asking Warcraft Logs', async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
		const response = await handleWclFightRequest(post({ ...good, fightID: 1.5 }), options);
		expect(response.status).toBe(400);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('returns the transformed data', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('{"data":{"ok":1}}', { status: 200 }))
		);
		const response = await handleWclFightRequest(post(good), options);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ ok: 1 });
	});

	it('answers 403 to crawlers and scripts without asking Warcraft Logs', async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
		const request = new Request('http://localhost/api/cast-events', {
			method: 'POST',
			body: JSON.stringify(good),
			headers: { 'content-type': 'application/json', 'user-agent': 'curl/8.0' }
		});
		const response = await handleWclFightRequest(request, options);
		expect(response.status).toBe(403);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('logs a Warcraft Logs failure before answering 502', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(
				async () =>
					new Response('{"errors":[{"message":"Internal server error"}]}', { status: 200 })
			)
		);
		const response = await handleWclFightRequest(post(good), options);
		expect(response.status).toBe(502);
		expect(warn).toHaveBeenCalledWith(
			'[api/cast-events] WCL returned GraphQL errors',
			expect.objectContaining({ detail: [{ message: 'Internal server error' }] })
		);
	});

	it('answers 502 when Warcraft Logs never answers', async () => {
		vi.useFakeTimers();
		try {
			// A fetch that hangs until the timeout aborts it.
			const hanging = vi.fn(
				(_url: string, init?: RequestInit) =>
					new Promise<Response>((_resolve, reject) => {
						init?.signal?.addEventListener('abort', () =>
							reject(new DOMException('The operation was aborted.', 'AbortError'))
						);
					})
			);
			vi.stubGlobal('fetch', hanging);
			const pending = handleWclFightRequest(post(good), options);
			await vi.advanceTimersByTimeAsync(10_000);
			const response = await pending;
			expect(response.status).toBe(502);
			expect(await response.json()).toEqual({ error: 'Failed to fetch' });
			expect(warn).toHaveBeenCalledWith(
				'[api/cast-events] WCL request failed',
				expect.objectContaining({ detail: expect.stringContaining('AbortError') })
			);
		} finally {
			vi.useRealTimers();
		}
	});

	it('answers 502 when the connection to Warcraft Logs fails', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => {
				throw new TypeError('fetch failed');
			})
		);
		const response = await handleWclFightRequest(post(good), options);
		expect(response.status).toBe(502);
	});

	it('answers 502 when Warcraft Logs answers something that is not JSON', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('<html>Bad gateway</html>', { status: 200 }))
		);
		const response = await handleWclFightRequest(post(good), options);
		expect(response.status).toBe(502);
	});

	it('answers 404 without logging for a private or missing report', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(
				async () =>
					new Response('{"errors":[{"message":"This report does not exist or is private."}]}', {
						status: 200
					})
			)
		);
		const response = await handleWclFightRequest(post(good), options);
		expect(response.status).toBe(404);
		expect(warn).not.toHaveBeenCalled();
	});

	it('passes a Warcraft Logs 429 and its Retry-After on to the visitor', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(
				async () =>
					new Response('Too Many Requests', { status: 429, headers: { 'retry-after': '30' } })
			)
		);
		const response = await handleWclFightRequest(post(good), options);
		expect(response.status).toBe(429);
		expect(response.headers.get('retry-after')).toBe('30');
	});

	/** A Map-backed stand-in for Cloudflare's cache, with the waitUntil promises kept. */
	function edge() {
		const store = new Map<string, Response>();
		const pending: Promise<unknown>[] = [];
		const cache = {
			match: vi.fn(async (key: string) => store.get(key)?.clone()),
			put: vi.fn(async (key: string, response: Response) => {
				store.set(key, response);
			})
		};
		const platform = {
			caches: { default: cache },
			ctx: { waitUntil: (promise: Promise<unknown>) => pending.push(promise) }
		} as unknown as App.Platform;
		return { store, cache, platform, settle: () => Promise.all(pending) };
	}

	it('keeps a good answer and serves the same fight from the cache', async () => {
		const fetchMock = vi.fn(async () => new Response('{"data":{"ok":1}}', { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);
		const { store, platform, settle } = edge();

		const first = await handleWclFightRequest(post(good), { ...options, platform });
		expect(await first.json()).toEqual({ ok: 1 });
		await settle();
		expect(store.size).toBe(1);
		const [key] = store.keys();
		// Not the request's own address, and tied to the route, report, fight and range.
		expect(key).toBe(
			'http://localhost/api/wcl-cache/api%2Fcast-events/AbCdEf1234567890/3/100/5000'
		);
		expect(store.get(key)?.headers.get('cache-control')).toBe(`public, max-age=${FIGHT_CACHE_S}`);

		const second = await handleWclFightRequest(post(good), { ...options, platform });
		expect(await second.json()).toEqual({ ok: 1 });
		// The cache's lifetime is not passed on to the browser.
		expect(second.headers.get('cache-control')).toBeNull();
		expect(fetchMock).toHaveBeenCalledTimes(1);

		// Another fight in the same report is a different entry.
		await handleWclFightRequest(post({ ...good, fightID: 4 }), { ...options, platform });
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('keeps no error answer', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(
				async () =>
					new Response('{"errors":[{"message":"This report does not exist or is private."}]}', {
						status: 200
					})
			)
		);
		const { cache, platform, settle } = edge();
		const response = await handleWclFightRequest(post(good), { ...options, platform });
		expect(response.status).toBe(404);
		await settle();
		expect(cache.put).not.toHaveBeenCalled();
	});

	it('answers 500 without detail when the transform throws', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('{"data":{"ok":1}}', { status: 200 }))
		);
		const response = await handleWclFightRequest(post(good), {
			...options,
			transform: () => {
				throw new Error('bad shape');
			}
		});
		expect(response.status).toBe(500);
		expect(await response.json()).toEqual({ error: 'Internal Server Error.' });
		error.mockRestore();
	});
});
