import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const token = vi.hoisted(() => {
	const state = { current: 'token' };
	return Object.assign(
		vi.fn(async () => state.current),
		{
			state,
			invalidate: vi.fn(() => {
				state.current = 'new-token';
			})
		}
	);
});
vi.mock('$lib/auth/blizzardTokenCache', () => ({ getOrRefreshBlizzardAccessToken: token }));
const logger = vi.hoisted(() => ({
	logServerWarn: vi.fn(),
	handleApiError: vi.fn(
		(_scope: string, _error: unknown, message: string, status: number) =>
			new Response(JSON.stringify({ error: message }), { status })
	)
}));
vi.mock('$lib/server/logger', () => logger);
// The hidden-page rule has its own tests; here it only says yes or no.
const hidden = vi.hoisted(() => ({
	hiddenFromVisitor: vi.fn(),
	sessionUserId: vi.fn(async () => null as string | null)
}));
vi.mock('$lib/server/hiddenCharacter', () => hidden);

import { GET } from '../+server';

type Event = Parameters<typeof GET>[0];

const BROWSER =
	'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';

function call(query: string, userAgent: string | null = BROWSER): Promise<Response> {
	const url = new URL(`http://localhost/api/blizzard?${query}`);
	const headers: Record<string, string> = {};
	if (userAgent) headers['user-agent'] = userAgent;
	const request = new Request(url, { headers });
	return GET({ url, request, locals: {} } as unknown as Event) as Promise<Response>;
}

const SUMMARY = {
	_links: { self: { href: 'https://example.test/self' } },
	id: 7,
	name: 'Testchar',
	realm: { key: { href: '' }, name: 'Tarren Mill', id: 1, slug: 'tarren-mill' }
};
const MEDIA = { assets: [{ key: 'inset', value: 'https://example.test/inset.jpg' }] };

const fetchMock = vi.fn();

function answer(summary: Response, media: Response | Error) {
	fetchMock.mockImplementation(async (url: string) => {
		if (url.includes('/character-media')) {
			if (media instanceof Error) throw media;
			return media;
		}
		return summary;
	});
}

beforeEach(() => {
	vi.clearAllMocks();
	hidden.hiddenFromVisitor.mockResolvedValue(false);
	token.state.current = 'token';
	vi.stubGlobal('fetch', fetchMock);
	answer(Response.json(SUMMARY), Response.json(MEDIA));
});
afterEach(() => vi.unstubAllGlobals());

describe('GET /api/blizzard', () => {
	it('answers the summary with its media, asking for the realm slug', async () => {
		const response = await call('name=Testchar&region=EU&realm=Tarren%20Mill');
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ ...SUMMARY, media: MEDIA });
		const urls = fetchMock.mock.calls.map((c) => String(c[0]));
		expect(urls[0]).toMatch(
			/^https:\/\/eu\.api\.blizzard\.com\/profile\/wow\/character\/tarren-mill\/testchar\?/
		);
	});

	it('refuses a region outside us/eu/kr/tw before calling Battle.net', async () => {
		for (const region of ['xx', 'foo.bar', 'eu.x']) {
			const response = await call(`name=Testchar&region=${region}&realm=tarren-mill`);
			expect(response.status, region).toBe(400);
		}
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('refuses missing parameters', async () => {
		expect((await call('name=Testchar&region=eu')).status).toBe(400);
	});

	it('does not spend Battle.net requests on crawlers and scripts', async () => {
		expect((await call('name=Testchar&region=eu&realm=tarren-mill', 'curl/8.0')).status).toBe(403);
		expect((await call('name=Testchar&region=eu&realm=tarren-mill', null)).status).toBe(403);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('answers 404 for a character Battle.net does not know, without logging an error', async () => {
		answer(new Response('{}', { status: 404 }), new Response('{}', { status: 404 }));
		const response = await call('name=Typo&region=eu&realm=tarren-mill');
		expect(response.status).toBe(404);
		expect(await response.json()).toEqual({ error: 'Character not found' });
		expect(logger.handleApiError).not.toHaveBeenCalled();
		expect(logger.logServerWarn).not.toHaveBeenCalled();
	});

	it('answers 502 when the summary fails', async () => {
		answer(new Response('', { status: 500 }), Response.json(MEDIA));
		expect((await call('name=Testchar&region=eu&realm=tarren-mill')).status).toBe(502);
	});

	it('gets a new app token and tries again once when Battle.net answers 401', async () => {
		fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
			const auth = (init.headers as Record<string, string>).Authorization;
			if (auth !== 'Bearer new-token') return new Response('', { status: 401 });
			return url.includes('/character-media') ? Response.json(MEDIA) : Response.json(SUMMARY);
		});
		const response = await call('name=Testchar&region=eu&realm=tarren-mill');
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ ...SUMMARY, media: MEDIA });
		expect(token.invalidate).toHaveBeenCalled();
		expect(fetchMock).toHaveBeenCalledTimes(4);
	});

	it('keeps the summary when only the media fails', async () => {
		for (const media of [new Response('{}', { status: 404 }), new TypeError('network down')]) {
			answer(Response.json(SUMMARY), media);
			const response = await call('name=Testchar&region=eu&realm=tarren-mill');
			expect(response.status).toBe(200);
			const body = await response.json();
			expect(body.name).toBe('Testchar');
			expect(body.media.assets).toEqual([]);
		}
	});
	it('looks up the hidden page under the key the character page uses', async () => {
		await call('name=%20Testchar%20&region=EU&realm=Tarren%20Mill');
		expect(hidden.hiddenFromVisitor).toHaveBeenCalledWith(
			{ region: 'eu', realm: 'tarren-mill', name: 'testchar' },
			expect.any(Function)
		);
		// The name is trimmed for Battle.net too.
		expect(String(fetchMock.mock.calls[0][0])).toContain('/tarren-mill/testchar?');
	});

	it('answers 404 for a hidden character, without calling Battle.net', async () => {
		hidden.hiddenFromVisitor.mockResolvedValue(true);
		const response = await call('name=Testchar&region=eu&realm=tarren-mill');
		expect(response.status).toBe(404);
		expect(await response.json()).toEqual({ error: 'Character not found' });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('fails closed when the hidden check cannot be made', async () => {
		hidden.hiddenFromVisitor.mockRejectedValue(new Error('database down'));
		const response = await call('name=Testchar&region=eu&realm=tarren-mill');
		expect(response.status).toBe(503);
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
