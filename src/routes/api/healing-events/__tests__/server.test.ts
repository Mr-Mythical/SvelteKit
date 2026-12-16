import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/auth/tokenCache', () => ({ getOrRefreshAccessToken: vi.fn(async () => 'token') }));

import { POST } from '../+server';

type Event = Parameters<typeof POST>[0];

const BROWSER =
	'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const BODY = { fightID: 3, code: 'AbCdEf1234567890', startTime: 100, endTime: 5000 };

function call(): Promise<Response> {
	const request = new Request('http://localhost/api/healing-events', {
		method: 'POST',
		headers: { 'content-type': 'application/json', 'user-agent': BROWSER },
		body: JSON.stringify(BODY)
	});
	return POST({ request } as unknown as Event) as Promise<Response>;
}

const fetchMock = vi.fn();

beforeEach(() => {
	vi.clearAllMocks();
	vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('POST /api/healing-events', () => {
	it('returns every series', async () => {
		fetchMock.mockResolvedValue(
			Response.json({
				data: {
					reportData: {
						report: {
							graph: {
								data: {
									series: [
										{ name: 'Total', data: [1, 2] },
										{ name: 'Testplayer', data: [1] }
									]
								}
							}
						}
					}
				}
			})
		);
		const response = await call();
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			seriesData: [
				{ name: 'Total', data: [1, 2] },
				{ name: 'Testplayer', data: [1] }
			]
		});
	});

	it.each([
		['a null report', { reportData: { report: null } }],
		['no reportData', { reportData: null }],
		['a null graph', { reportData: { report: { graph: null } } }]
	])('answers an empty list for %s instead of a 500', async (_label, data) => {
		fetchMock.mockResolvedValue(Response.json({ data }));
		const response = await call();
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ seriesData: [] });
	});
});
