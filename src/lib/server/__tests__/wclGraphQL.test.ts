import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/auth/tokenCache', () => ({ getOrRefreshAccessToken: vi.fn(async () => 'token') }));

import {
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
});

describe('handleWclFightRequest', () => {
	const post = (body: unknown) =>
		new Request('http://localhost/api/cast-events', {
			method: 'POST',
			body: JSON.stringify(body),
			headers: { 'content-type': 'application/json' }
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

	it('logs a Warcraft Logs failure before answering 502', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(
				async () =>
					new Response('{"errors":[{"message":"You do not have permission"}]}', { status: 200 })
			)
		);
		const response = await handleWclFightRequest(post(good), options);
		expect(response.status).toBe(502);
		expect(warn).toHaveBeenCalledWith(
			'[api/cast-events] WCL returned GraphQL errors',
			expect.objectContaining({ detail: [{ message: 'You do not have permission' }] })
		);
	});
});
