import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/auth/tokenCache', () => ({ getOrRefreshAccessToken: vi.fn(async () => 'token') }));
const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

import { POST } from '../+server';

type Event = Parameters<typeof POST>[0];

const BROWSER =
	'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const BODY = { code: 'AbCdEf1234567890', fightID: 3 };

function call(body: unknown = BODY, userAgent = BROWSER): Promise<Response> {
	const request = new Request('http://localhost/api/player-details', {
		method: 'POST',
		headers: { 'content-type': 'application/json', 'user-agent': userAgent },
		body: typeof body === 'string' ? body : JSON.stringify(body)
	});
	return POST({ request } as unknown as Event) as Promise<Response>;
}

const fetchMock = vi.fn();

beforeEach(() => {
	vi.clearAllMocks();
	vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('POST /api/player-details', () => {
	it('returns the healers', async () => {
		const healers = [{ name: 'Testhealer', id: 7, type: 'Priest' }];
		fetchMock.mockResolvedValue(
			Response.json({
				data: {
					reportData: { report: { playerDetails: { data: { playerDetails: { healers } } } } }
				}
			})
		);
		const response = await call();
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ healerData: healers });
	});

	it('answers an empty list for a null report instead of a 500', async () => {
		fetchMock.mockResolvedValue(Response.json({ data: { reportData: { report: null } } }));
		const response = await call();
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ healerData: [] });
	});

	it('refuses a bad body and a body over the size cap before asking Warcraft Logs', async () => {
		expect((await call({ code: '', fightID: 3 })).status).toBe(400);
		expect((await call({ code: 'not a code!', fightID: 3 })).status).toBe(400);
		expect((await call({ code: 'A'.repeat(33), fightID: 3 })).status).toBe(400);
		expect((await call({ ...BODY, fightID: 1.5 })).status).toBe(400);
		expect((await call({ ...BODY, fightID: -1 })).status).toBe(400);
		expect((await call('not json')).status).toBe(400);
		expect((await call({ ...BODY, pad: 'x'.repeat(40 * 1024) })).status).toBe(413);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('does not spend Warcraft Logs points on crawlers', async () => {
		const bot = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
		expect((await call(BODY, bot)).status).toBe(403);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('logs a Warcraft Logs failure and passes a rate limit on as 429', async () => {
		fetchMock.mockResolvedValue(
			new Response('slow down', { status: 429, headers: { 'retry-after': '30' } })
		);
		const response = await call();
		expect(response.status).toBe(429);
		expect(response.headers.get('retry-after')).toBe('30');
		expect(warn).toHaveBeenCalled();
	});

	it('answers 404 for a missing or private report, without logging it', async () => {
		fetchMock.mockResolvedValue(
			Response.json({ errors: [{ message: 'This report does not exist.' }], data: null })
		);
		const response = await call();
		expect(response.status).toBe(404);
		expect(warn).not.toHaveBeenCalled();
	});
});
