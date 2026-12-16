import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/auth/tokenCache', () => ({ getOrRefreshAccessToken: vi.fn(async () => 'token') }));

import { POST } from '../+server';

type Event = Parameters<typeof POST>[0];

const BROWSER =
	'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const BODY = { fightID: 3, code: 'AbCdEf1234567890', startTime: 100, endTime: 5000 };

function call(userAgent: string | null = BROWSER): Promise<Response> {
	const headers: Record<string, string> = { 'content-type': 'application/json' };
	if (userAgent) headers['user-agent'] = userAgent;
	const request = new Request('http://localhost/api/cast-events', {
		method: 'POST',
		headers,
		body: JSON.stringify(BODY)
	});
	return POST({ request } as unknown as Event) as Promise<Response>;
}

const fetchMock = vi.fn();

function sentFilter(call: number): string {
	const init = fetchMock.mock.calls[call][1] as RequestInit;
	return JSON.parse(String(init.body)).variables.filter;
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('POST /api/cast-events', () => {
	it('answers the casts, filtered to healer cooldowns', async () => {
		fetchMock.mockImplementation(async () =>
			Response.json({
				data: {
					reportData: {
						report: {
							events: {
								data: [
									{ type: 'cast', abilityGameID: 1, timestamp: 200 },
									{ type: 'begincast', abilityGameID: 1, timestamp: 150 }
								]
							}
						}
					}
				}
			})
		);
		const response = await call();
		expect(response.status).toBe(200);
		expect((await response.json()).castEvents).toEqual([
			{ type: 'cast', abilityGameID: 1, timestamp: 200 }
		]);
		const filter = sentFilter(0);
		expect(filter).toMatch(/^ability\.id IN \(\d+(, \d+)*\) AND source\.spec IN \(/);
		// Built once: the next request sends the same filter.
		await call();
		expect(sentFilter(1)).toBe(filter);
	});

	it('answers an empty list, not a 500, when Warcraft Logs returns no report', async () => {
		fetchMock.mockResolvedValue(Response.json({ data: { reportData: { report: null } } }));
		const response = await call();
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ castEvents: [] });
	});

	it('does not spend Warcraft Logs points on crawlers and scripts', async () => {
		expect((await call('Mozilla/5.0 (compatible; Googlebot/2.1)')).status).toBe(403);
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
