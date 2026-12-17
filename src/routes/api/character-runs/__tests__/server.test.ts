import { beforeEach, describe, expect, it, vi } from 'vitest';

const runs = vi.hoisted(() => ({ lookupCharacterSeason: vi.fn() }));
vi.mock('$lib/server/characterRuns', () => runs);
vi.mock('$lib/server/seasonProfile', () => ({ dungeonTimerMs: () => 1_800_000 }));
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

function call(query: string, userAgent = 'Mozilla/5.0 Firefox/120.0'): Promise<Response> {
	const url = new URL(`https://example.test/api/character-runs?${query}`);
	const request = new Request(url, { headers: { 'user-agent': userAgent } });
	return GET({ url, request, locals: {} } as unknown as Event) as Promise<Response>;
}

const RUN = { dungeon: 'Test Dungeon', mythic_level: 12, num_keystone_upgrades: 1, score: 300 };

beforeEach(() => {
	vi.clearAllMocks();
	hidden.hiddenFromVisitor.mockResolvedValue(false);
	runs.lookupCharacterSeason.mockResolvedValue({
		result: { status: 'ok', profile: { runs: [RUN] } }
	});
});

describe('GET /api/character-runs', () => {
	it('answers 403 to crawlers and scripts without asking Battle.net', async () => {
		const response = await call('name=Testchar&region=eu&realm=tarren-mill', 'curl/8.0');
		expect(response.status).toBe(403);
		expect(hidden.hiddenFromVisitor).not.toHaveBeenCalled();
		expect(runs.lookupCharacterSeason).not.toHaveBeenCalled();
	});

	it("returns a visible character's runs, looked up under the character page's key", async () => {
		const response = await call('name=%20Testchar%20&region=EU&realm=Tarren%20Mill');
		expect(response.status).toBe(200);
		const body = await response.json();
		expect(body.runs).toHaveLength(1);
		expect(body.runs[0]).toMatchObject({ dungeon: 'Test Dungeon', score: 300 });

		const key = { region: 'eu', realm: 'tarren-mill', name: 'testchar' };
		expect(hidden.hiddenFromVisitor).toHaveBeenCalledWith(key, expect.any(Function));
		expect(runs.lookupCharacterSeason).toHaveBeenCalledWith('eu', 'tarren-mill', 'testchar');
	});

	it('answers a hidden character like an unknown one, without calling Battle.net', async () => {
		hidden.hiddenFromVisitor.mockResolvedValue(true);
		const response = await call('name=Testchar&region=eu&realm=tarren-mill');
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ runs: [] });
		expect(runs.lookupCharacterSeason).not.toHaveBeenCalled();
	});

	it('fails closed when the hidden check cannot be made', async () => {
		hidden.hiddenFromVisitor.mockRejectedValue(new Error('database down'));
		const response = await call('name=Testchar&region=eu&realm=tarren-mill');
		expect(response.status).toBe(503);
		expect(runs.lookupCharacterSeason).not.toHaveBeenCalled();
	});

	it('refuses missing parameters and unknown regions', async () => {
		expect((await call('name=Testchar&region=eu')).status).toBe(400);
		expect((await call('name=Testchar&region=xx&realm=tarren-mill')).status).toBe(400);
		expect(hidden.hiddenFromVisitor).not.toHaveBeenCalled();
	});

	it('answers 502 when Battle.net does not answer', async () => {
		runs.lookupCharacterSeason.mockResolvedValue({ result: { status: 'error' } });
		expect((await call('name=Testchar&region=eu&realm=tarren-mill')).status).toBe(502);
	});
});
