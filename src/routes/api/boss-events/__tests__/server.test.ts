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
	const request = new Request('http://localhost/api/boss-events', {
		method: 'POST',
		headers,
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

describe('POST /api/boss-events', () => {
	it('lists only the abilities that were cast in the fight', async () => {
		fetchMock.mockResolvedValue(
			Response.json({
				data: {
					reportData: {
						report: {
							events: {
								data: [
									{ type: 'cast', abilityGameID: 2, timestamp: 200 },
									{ type: 'cast', abilityGameID: 2, timestamp: 300 },
									{ type: 'begincast', abilityGameID: 3, timestamp: 400 },
									{ type: 'cast', abilityGameID: 1, timestamp: 500 }
								]
							},
							masterData: {
								abilities: [
									{ gameID: 1, name: 'Bravo Slam', icon: 'b.jpg' },
									{ gameID: 2, name: 'Alpha Wave', icon: 'a.jpg' },
									{ gameID: 3, name: 'Charlie Beam', icon: 'c.jpg' },
									{ gameID: 4, name: 'Delta Never', icon: 'd.jpg' }
								]
							}
						}
					}
				}
			})
		);
		const response = await call();
		expect(response.status).toBe(200);
		const body = await response.json();
		expect(body.castEvents).toHaveLength(3);
		expect(body.abilities.map((a: { name: string }) => a.name)).toEqual([
			'Alpha Wave',
			'Bravo Slam'
		]);
	});

	it('does not spend Warcraft Logs points on crawlers and scripts', async () => {
		expect((await call('curl/8.0')).status).toBe(403);
		expect((await call(null)).status).toBe(403);
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
