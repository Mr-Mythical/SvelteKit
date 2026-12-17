import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ resolveScore: vi.fn() }));
vi.mock('$lib/server/scoreSources', () => ({
	blizzardScoreSource: { name: 'blizzard' },
	resolveScore: mocks.resolveScore
}));

// The hidden-page rule has its own tests; here it only says yes or no.
const hidden = vi.hoisted(() => ({
	hiddenFromVisitor: vi.fn(),
	sessionUserId: vi.fn(async () => null as string | null)
}));
vi.mock('$lib/server/hiddenCharacter', () => hidden);
vi.mock('$lib/server/logger', () => ({
	handleApiError: (_scope: string, _error: unknown, message: string, status: number) =>
		Response.json({ error: message }, { status })
}));

import { GET } from '../+server';

type Event = Parameters<typeof GET>[0];

async function call(
	query = 'name=Testchar&region=eu&realm=tarren-mill',
	userAgent = 'Mozilla/5.0 Firefox/120.0'
) {
	const headers: Record<string, string> = {};
	const url = new URL(`http://localhost/api/character-score?${query}`);
	const request = new Request(url, { headers: { 'user-agent': userAgent } });
	const response = (await GET({
		url,
		request,
		locals: {},
		setHeaders: (h: Record<string, string>) => Object.assign(headers, h)
	} as unknown as Event)) as Response;
	return { response, headers };
}

function answers(score: number | null, status: number | null) {
	mocks.resolveScore.mockResolvedValue({
		result: { score, source: score === null ? null : 'blizzard' },
		attemptsBySource: { blizzard: [{ realm: 'tarren-mill', name: 'Testchar', status }] }
	});
}

beforeEach(() => {
	vi.clearAllMocks();
	hidden.hiddenFromVisitor.mockResolvedValue(false);
});

describe('GET /api/character-score', () => {
	it('lets the browser, and only the browser, keep a score for five minutes', async () => {
		answers(2500.5, 200);
		const { response, headers } = await call();
		expect(await response.json()).toEqual({ score: 2500.5, source: 'blizzard' });
		expect(headers['cache-control']).toBe('private, max-age=300');
	});

	it("keeps Battle.net's 404 too: the character has no score", async () => {
		answers(null, 404);
		expect((await call()).headers['cache-control']).toBe('private, max-age=300');
	});

	it('keeps a 200 with no rating: the character has no score this season', async () => {
		answers(null, 200);
		const { response, headers } = await call();
		expect(await response.json()).toEqual({ score: null, source: null });
		expect(headers['cache-control']).toBe('private, max-age=300');
	});

	it('does not keep a 200 whose body could not be read', async () => {
		mocks.resolveScore.mockResolvedValue({
			result: { score: null, source: null },
			attemptsBySource: {
				blizzard: [
					{ realm: 'tarren-mill', name: 'Testchar', status: 200 },
					{ realm: 'tarren-mill', name: 'Testchar', status: null }
				]
			}
		});
		expect((await call()).headers['cache-control']).toBe('no-store');
	});

	it('does not keep a null score that came from an outage or a timeout', async () => {
		for (const status of [503, 429, null]) {
			answers(null, status);
			const { response, headers } = await call();
			expect(await response.json()).toEqual({ score: null, source: null });
			expect(headers['cache-control'], String(status)).toBe('no-store');
		}
	});

	it('answers a hidden character like one with no score, before asking Battle.net', async () => {
		hidden.hiddenFromVisitor.mockResolvedValue(true);
		const { response, headers } = await call('name=Hiddenchar&region=eu&realm=test-realm');
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ score: null, source: null });
		expect(headers['cache-control']).toBe('private, max-age=300');
		expect(hidden.hiddenFromVisitor).toHaveBeenCalledWith(
			{ region: 'eu', realm: 'test-realm', name: 'hiddenchar' },
			expect.any(Function)
		);
		expect(mocks.resolveScore).not.toHaveBeenCalled();
	});

	it('answers 503 and shows nothing when the hidden check fails', async () => {
		hidden.hiddenFromVisitor.mockRejectedValue(new Error('database down'));
		const { response } = await call();
		expect(response.status).toBe(503);
		expect(mocks.resolveScore).not.toHaveBeenCalled();
	});

	it('answers 403 to crawlers and scripts without asking Battle.net', async () => {
		const { response } = await call(undefined, 'curl/8.0');
		expect(response.status).toBe(403);
		expect(mocks.resolveScore).not.toHaveBeenCalled();
	});

	it('refuses an unknown region', async () => {
		const { response } = await call('name=Testchar&region=xx&realm=tarren-mill');
		expect(response.status).toBe(400);
		expect(mocks.resolveScore).not.toHaveBeenCalled();
	});
});
