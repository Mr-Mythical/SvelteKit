import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	checkCharacter: vi.fn(),
	getScoreGoalRows: vi.fn(),
	listScoreGoals: vi.fn(),
	recordGoalScore: vi.fn(),
	saveScoreGoal: vi.fn(),
	deleteScoreGoal: vi.fn(),
	isCharacterHidden: vi.fn(),
	hiddenAmong: vi.fn(),
	getStoredCharacters: vi.fn()
}));
vi.mock('$lib/db/characterSnapshots', () => ({ isCharacterHidden: mocks.isCharacterHidden }));
vi.mock('$lib/db/publicProfiles', () => ({ hiddenAmong: mocks.hiddenAmong }));
// The shared hidden-page rule asks for a client; the queries are mocked.
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => ({}) }));
vi.mock('$lib/data/myWow/userCharacters', () => ({
	getStoredCharacters: mocks.getStoredCharacters
}));
vi.mock('$lib/server/characterRuns', () => ({ checkCharacter: mocks.checkCharacter }));
vi.mock('$lib/db/scoreGoals', () => ({
	MAX_GOALS_PER_USER: 20,
	getScoreGoalRows: mocks.getScoreGoalRows,
	listScoreGoals: mocks.listScoreGoals,
	recordGoalScore: mocks.recordGoalScore,
	saveScoreGoal: mocks.saveScoreGoal,
	deleteScoreGoal: mocks.deleteScoreGoal
}));
vi.mock('$lib/server/logger', () => ({
	logServerWarn: vi.fn(),
	handleApiError: () =>
		new Response(JSON.stringify({ error: 'Internal Server Error.' }), { status: 500 })
}));

import { GET, POST } from '../+server';

type GetEvent = Parameters<typeof GET>[0];
type PostEvent = Parameters<typeof POST>[0];

const locals = { getSession: async () => ({ user: { id: 'user-1' } }) };
const NOW = Date.now();
const HOUR = 60 * 60 * 1000;

function goalRow(id: number, hoursAgo: number, name = `testchar${id}`) {
	return {
		id,
		region: 'eu',
		realm: 'tarren-mill',
		characterName: name,
		targetScore: 3000,
		currentScore: 2500,
		lastCheckedAt: new Date(NOW - hoursAgo * HOUR),
		achievedAt: null
	};
}

function post(body: unknown): Promise<Response> {
	const request = new Request('http://localhost/api/score-goals', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body)
	});
	return POST({ request, locals } as unknown as PostEvent) as Promise<Response>;
}

const GOAL = { characterName: 'Testchar', realm: 'Tarren Mill', region: 'eu', targetScore: 3000 };

beforeEach(() => {
	vi.clearAllMocks();
	mocks.listScoreGoals.mockResolvedValue([]);
	mocks.getScoreGoalRows.mockResolvedValue([]);
	mocks.saveScoreGoal.mockResolvedValue('saved');
	mocks.checkCharacter.mockResolvedValue({ status: 'ok', profile: { score: 2600 } });
	mocks.isCharacterHidden.mockResolvedValue(false);
	mocks.hiddenAmong.mockResolvedValue(new Set());
	mocks.getStoredCharacters.mockResolvedValue([]);
});

describe('GET /api/score-goals', () => {
	it('refreshes only a few stale goals per read, never a fresh one', async () => {
		// Twenty stale goals, checked 1..20 hours ago, plus one fresh one.
		const rows = Array.from({ length: 20 }, (_, i) => goalRow(i + 1, i + 1));
		rows.push(goalRow(99, 0));
		mocks.getScoreGoalRows.mockResolvedValue(rows);

		const response = (await GET({ locals } as unknown as GetEvent)) as Response;
		expect(response.status).toBe(200);
		expect(mocks.checkCharacter).toHaveBeenCalledTimes(3);
		const refreshed = mocks.recordGoalScore.mock.calls.map((call) => call[0].id);
		expect(new Set(refreshed).size).toBe(3);
		expect(refreshed).not.toContain(99);
	});

	it('does not let goals that keep failing starve the healthy ones', async () => {
		// Three goals on characters Battle.net no longer knows, checked longest
		// ago, and five healthy stale goals. A failed check does not move
		// lastCheckedAt, so the dead three stay the oldest on every read.
		const dead = [
			goalRow(1, 30, 'gonechar1'),
			goalRow(2, 29, 'gonechar2'),
			goalRow(3, 28, 'gonechar3')
		];
		const healthy = [4, 5, 6, 7, 8].map((id) => goalRow(id, id));
		mocks.getScoreGoalRows.mockResolvedValue([...dead, ...healthy]);
		mocks.checkCharacter.mockImplementation(async (key: { name: string }) =>
			key.name.includes('gonechar')
				? { status: 'none' }
				: { status: 'ok', profile: { score: 2600 } }
		);

		// A fixed pseudo-random sequence keeps the test deterministic.
		let seed = 7;
		const random = vi.spyOn(Math, 'random').mockImplementation(() => {
			seed = (seed * 16807) % 2147483647;
			return seed / 2147483647;
		});
		try {
			const readsWithHealthyRefresh = new Set<number>();
			for (let read = 0; read < 12; read++) {
				mocks.recordGoalScore.mockClear();
				mocks.checkCharacter.mockClear();
				await GET({ locals } as unknown as GetEvent);
				expect(mocks.checkCharacter).toHaveBeenCalledTimes(3);
				if (mocks.recordGoalScore.mock.calls.length > 0) readsWithHealthyRefresh.add(read);
			}
			expect(readsWithHealthyRefresh.size).toBeGreaterThanOrEqual(2);
		} finally {
			random.mockRestore();
		}
	});

	it('reaches every stale goal over enough reads', async () => {
		const rows = [1, 2, 3, 4, 5, 6, 7, 8].map((id) => goalRow(id, id));
		mocks.getScoreGoalRows.mockResolvedValue(rows);
		let seed = 11;
		const random = vi.spyOn(Math, 'random').mockImplementation(() => {
			seed = (seed * 16807) % 2147483647;
			return seed / 2147483647;
		});
		try {
			for (let read = 0; read < 20; read++) await GET({ locals } as unknown as GetEvent);
		} finally {
			random.mockRestore();
		}
		const refreshed = new Set(mocks.recordGoalScore.mock.calls.map((call) => call[0].id));
		expect([...refreshed].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
	});

	it('keeps the stored score when Battle.net fails or has no such character', async () => {
		mocks.getScoreGoalRows.mockResolvedValue([goalRow(1, 2), goalRow(2, 3)]);
		mocks.checkCharacter
			.mockResolvedValueOnce({ status: 'error' })
			.mockResolvedValueOnce({ status: 'none' });
		const response = (await GET({ locals } as unknown as GetEvent)) as Response;
		expect(response.status).toBe(200);
		expect(mocks.recordGoalScore).not.toHaveBeenCalled();
		// One lookup per goal: no second Battle.net call after a failed one.
		expect(mocks.checkCharacter).toHaveBeenCalledTimes(2);
	});
});

describe('POST /api/score-goals', () => {
	it('saves a goal with the score Battle.net gives', async () => {
		const response = await post(GOAL);
		expect(response.status).toBe(200);
		expect(mocks.saveScoreGoal).toHaveBeenCalledWith(
			'user-1',
			expect.objectContaining({
				characterName: 'testchar',
				realm: 'tarren-mill',
				currentScore: 2600
			})
		);
	});

	it('refuses a new goal past the limit before any Battle.net request', async () => {
		mocks.getScoreGoalRows.mockResolvedValue(
			Array.from({ length: 20 }, (_, i) => goalRow(i + 1, 0, `othertest${i}`))
		);
		const response = await post(GOAL);
		expect(response.status).toBe(409);
		expect(mocks.checkCharacter).not.toHaveBeenCalled();
		expect(mocks.saveScoreGoal).not.toHaveBeenCalled();
	});

	it('still lets a player at the limit change an existing goal', async () => {
		const rows = Array.from({ length: 19 }, (_, i) => goalRow(i + 1, 0, `othertest${i}`));
		rows.push(goalRow(20, 0, 'testchar'));
		mocks.getScoreGoalRows.mockResolvedValue(rows);
		expect((await post(GOAL)).status).toBe(200);
		expect(mocks.checkCharacter).toHaveBeenCalledTimes(1);
	});

	it('answers 503, not "no score", when Battle.net does not answer', async () => {
		mocks.checkCharacter.mockResolvedValue({ status: 'error' });
		const response = await post(GOAL);
		expect(response.status).toBe(503);
		expect(mocks.checkCharacter).toHaveBeenCalledTimes(1);
		expect(mocks.saveScoreGoal).not.toHaveBeenCalled();
	});

	it('answers 422 for a character Battle.net does not know', async () => {
		mocks.checkCharacter.mockResolvedValue({ status: 'none' });
		const response = await post(GOAL);
		expect(response.status).toBe(422);
		expect(mocks.saveScoreGoal).not.toHaveBeenCalled();
	});

	it('answers 409 when the save finds the limit reached after all', async () => {
		mocks.saveScoreGoal.mockResolvedValue('limit-reached');
		expect((await post(GOAL)).status).toBe(409);
	});
});

describe('score goals on a hidden character', () => {
	const OWNED = {
		region: 'eu',
		realmSlug: 'tarren-mill',
		realmName: 'Tarren Mill',
		characterName: 'Testchar',
		level: 90,
		className: 'Mage',
		raceName: null,
		faction: null,
		fetchedAt: new Date()
	};

	it('refuses a goal from anyone but the owner, before asking Battle.net', async () => {
		mocks.isCharacterHidden.mockResolvedValue(true);
		const response = await post(GOAL);
		expect(response.status).toBe(404);
		expect(await response.json()).toEqual({
			error: "This character's owner has hidden their page."
		});
		expect(mocks.isCharacterHidden).toHaveBeenCalledWith(
			{ region: 'eu', realm: 'tarren-mill', name: 'testchar' },
			expect.anything()
		);
		expect(mocks.checkCharacter).not.toHaveBeenCalled();
		expect(mocks.saveScoreGoal).not.toHaveBeenCalled();
	});

	it('takes a goal from the owner', async () => {
		mocks.isCharacterHidden.mockResolvedValue(true);
		mocks.getStoredCharacters.mockResolvedValue([OWNED]);
		expect((await post(GOAL)).status).toBe(200);
		expect(mocks.getStoredCharacters.mock.calls[0][0]).toBe('user-1');
		expect(mocks.saveScoreGoal).toHaveBeenCalled();
	});

	it('reads the roster only for a hidden character', async () => {
		expect((await post(GOAL)).status).toBe(200);
		expect(mocks.getStoredCharacters).not.toHaveBeenCalled();
	});

	it('keeps the stored score of a goal whose character was hidden since', async () => {
		mocks.isCharacterHidden.mockResolvedValue(true);
		mocks.getScoreGoalRows.mockResolvedValue([goalRow(1, 5)]);
		const response = (await GET({ locals } as unknown as GetEvent)) as Response;
		expect(response.status).toBe(200);
		expect(mocks.checkCharacter).not.toHaveBeenCalled();
		expect(mocks.recordGoalScore).not.toHaveBeenCalled();
	});

	it("leaves another player's hidden character out of the goal list", async () => {
		mocks.listScoreGoals.mockResolvedValue([
			goalRow(1, 0, 'Shownchar'),
			goalRow(2, 0, 'Hiddenchar')
		]);
		mocks.hiddenAmong.mockResolvedValue(new Set(['eu:tarren-mill:hiddenchar']));
		const response = (await GET({ locals } as unknown as GetEvent)) as Response;
		const body = (await response.json()) as { goals: { characterName: string }[] };
		expect(body.goals.map((g) => g.characterName)).toEqual(['Shownchar']);
		expect(JSON.stringify(body)).not.toContain('Hiddenchar');
	});

	it("keeps the owner's own goal on their hidden character", async () => {
		mocks.listScoreGoals.mockResolvedValue([goalRow(1, 0, 'Testchar')]);
		mocks.hiddenAmong.mockResolvedValue(new Set(['eu:tarren-mill:testchar']));
		mocks.getStoredCharacters.mockResolvedValue([OWNED]);
		const response = (await GET({ locals } as unknown as GetEvent)) as Response;
		const body = (await response.json()) as { goals: { characterName: string }[] };
		expect(body.goals.map((g) => g.characterName)).toEqual(['Testchar']);
	});

	it('fails closed when the hidden check cannot be made', async () => {
		mocks.listScoreGoals.mockResolvedValue([goalRow(1, 0, 'Hiddenchar')]);
		mocks.hiddenAmong.mockRejectedValue(new Error('database down'));
		const response = (await GET({ locals } as unknown as GetEvent)) as Response;
		expect(response.status).toBe(500);
	});
});
