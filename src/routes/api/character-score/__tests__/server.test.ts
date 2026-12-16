import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ resolveScore: vi.fn() }));
vi.mock('$lib/server/scoreSources', () => ({
	blizzardScoreSource: { name: 'blizzard' },
	resolveScore: mocks.resolveScore
}));

import { GET } from '../+server';

type Event = Parameters<typeof GET>[0];

async function call(query = 'name=Testchar&region=eu&realm=tarren-mill') {
	const headers: Record<string, string> = {};
	const url = new URL(`http://localhost/api/character-score?${query}`);
	const response = (await GET({
		url,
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

beforeEach(() => vi.clearAllMocks());

describe('GET /api/character-score', () => {
	it('lets the browser keep a score for five minutes', async () => {
		answers(2500.5, 200);
		const { response, headers } = await call();
		expect(await response.json()).toEqual({ score: 2500.5, source: 'blizzard' });
		expect(headers['cache-control']).toBe('public, max-age=300');
	});

	it("keeps Battle.net's 404 too: the character has no score", async () => {
		answers(null, 404);
		expect((await call()).headers['cache-control']).toBe('public, max-age=300');
	});

	it('keeps a 200 with no rating: the character has no score this season', async () => {
		answers(null, 200);
		const { response, headers } = await call();
		expect(await response.json()).toEqual({ score: null, source: null });
		expect(headers['cache-control']).toBe('public, max-age=300');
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

	it('refuses an unknown region', async () => {
		const { response } = await call('name=Testchar&region=xx&realm=tarren-mill');
		expect(response.status).toBe(400);
		expect(mocks.resolveScore).not.toHaveBeenCalled();
	});
});
