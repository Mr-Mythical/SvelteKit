import { beforeEach, describe, expect, it, vi } from 'vitest';
import { weekStartFor } from '$lib/calculations/goalPlan';

const goalsDb = vi.hoisted(() => ({
	getScoreGoalRows: vi.fn(),
	getGoalWeek: vi.fn(),
	recordGoalScore: vi.fn()
}));
const snapshots = vi.hoisted(() => ({ getCharacterWeeks: vi.fn() }));
const runs = vi.hoisted(() => ({ checkCharacter: vi.fn() }));
const privacy = vi.hoisted(() => ({
	hiddenAmong: vi.fn(),
	getStoredCharacters: vi.fn()
}));

vi.mock('$lib/db/scoreGoals', () => goalsDb);
vi.mock('$lib/db/characterSnapshots', () => snapshots);
vi.mock('$lib/db/publicProfiles', () => ({ hiddenAmong: privacy.hiddenAmong }));
vi.mock('$lib/data/myWow/userCharacters', () => ({
	getStoredCharacters: privacy.getStoredCharacters
}));
vi.mock('$lib/db/discordLinks', () => ({ getLinkByUser: vi.fn() }));
vi.mock('$lib/server/characterRuns', async (original) => ({
	...(await original<typeof import('$lib/server/characterRuns')>()),
	checkCharacter: runs.checkCharacter
}));

import { buildGoalDigest, DIGEST_MAX_GOALS } from '../digest';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
// A Thursday: the EU week started on the Wednesday reset before it.
const now = new Date('2026-12-10T12:00:00Z');
const thisWeek = weekStartFor('eu', now);
const lastWeek = new Date(thisWeek.getTime() - WEEK_MS);

let nextId = 1;
function row(overrides: Record<string, unknown> = {}) {
	const id = nextId++;
	return {
		id,
		userId: 'u1',
		region: 'eu',
		realm: 'tarren-mill',
		characterName: `brindle${id}`,
		className: null,
		targetScore: 3000,
		startScore: 2500,
		currentScore: 2800,
		scoreColor: null,
		lastCheckedAt: new Date('2026-12-01T00:00:00Z'),
		achievedAt: null as Date | null,
		createdAt: new Date(`2026-11-${10 + id}T00:00:00Z`),
		updatedAt: new Date('2026-12-01T00:00:00Z'),
		...overrides
	};
}

function found(score: number) {
	return {
		status: 'ok',
		profile: { score, runs: [], name: null, className: null }
	};
}

beforeEach(() => {
	vi.clearAllMocks();
	nextId = 1;
	runs.checkCharacter.mockResolvedValue(found(2850));
	privacy.hiddenAmong.mockResolvedValue(new Set());
	privacy.getStoredCharacters.mockResolvedValue([]);
	snapshots.getCharacterWeeks.mockResolvedValue([]);
	goalsDb.getGoalWeek.mockResolvedValue(null);
	goalsDb.recordGoalScore.mockResolvedValue(undefined);
});

describe('buildGoalDigest', () => {
	it('keeps goals in the region, and unreached ones when asked', async () => {
		const unreached = row();
		goalsDb.getScoreGoalRows.mockResolvedValue([
			unreached,
			row({ region: 'us' }),
			row({ achievedAt: new Date() })
		]);
		const digest = await buildGoalDigest('u1', {
			region: 'eu',
			unreachedOnly: true,
			compare: 'last-week',
			now
		});
		expect(digest.total).toBe(1);
		expect(digest.goals.map((g) => g.characterName)).toEqual([unreached.characterName]);
	});

	it('looks up a few goals, the closest to their target first, and counts the rest', async () => {
		const rows = Array.from({ length: 8 }, (_, i) => row({ currentScore: 2000 + i * 100 }));
		goalsDb.getScoreGoalRows.mockResolvedValue(rows);
		const digest = await buildGoalDigest('u1', { compare: 'this-week', now });
		expect(digest.total).toBe(8);
		expect(digest.goals).toHaveLength(DIGEST_MAX_GOALS);
		expect(runs.checkCharacter).toHaveBeenCalledTimes(DIGEST_MAX_GOALS);
		// Stored scores 2700, 2600, … are the closest to 3000.
		expect(digest.goals.map((g) => g.characterName)).toEqual(
			rows
				.slice()
				.reverse()
				.slice(0, DIGEST_MAX_GOALS)
				.map((r) => r.characterName)
		);
	});

	it("leaves out a goal on someone else's hidden character, without looking it up", async () => {
		const visible = row();
		const hidden = row();
		goalsDb.getScoreGoalRows.mockResolvedValue([visible, hidden]);
		privacy.hiddenAmong.mockResolvedValue(new Set([`eu:tarren-mill:${hidden.characterName}`]));
		const digest = await buildGoalDigest('u1', { compare: 'this-week', now });
		expect(digest.total).toBe(1);
		expect(digest.goals.map((g) => g.characterName)).toEqual([visible.characterName]);
		expect(runs.checkCharacter).toHaveBeenCalledTimes(1);
	});

	it("keeps a goal on the user's own hidden character", async () => {
		const own = row();
		goalsDb.getScoreGoalRows.mockResolvedValue([own]);
		privacy.hiddenAmong.mockResolvedValue(new Set([`eu:tarren-mill:${own.characterName}`]));
		privacy.getStoredCharacters.mockResolvedValue([
			{ region: 'eu', realmSlug: 'tarren-mill', characterName: own.characterName }
		]);
		const digest = await buildGoalDigest('u1', { compare: 'this-week', now });
		expect(digest.goals.map((g) => g.characterName)).toEqual([own.characterName]);
	});

	it('reads no roster when no goal is hidden, and fails closed when the check fails', async () => {
		goalsDb.getScoreGoalRows.mockResolvedValue([row()]);
		await buildGoalDigest('u1', { compare: 'this-week', now });
		expect(privacy.getStoredCharacters).not.toHaveBeenCalled();

		privacy.hiddenAmong.mockRejectedValue(new Error('db down'));
		await expect(buildGoalDigest('u1', { compare: 'this-week', now })).rejects.toThrow();
		expect(runs.checkCharacter).toHaveBeenCalledTimes(1);
	});

	it('passes maxRetries to each lookup', async () => {
		goalsDb.getScoreGoalRows.mockResolvedValue([row(), row()]);
		await buildGoalDigest('u1', { compare: 'this-week', maxRetries: 0, now });
		expect(runs.checkCharacter).toHaveBeenCalledTimes(2);
		for (const call of runs.checkCharacter.mock.calls) {
			expect(call[1]).toEqual({ now, maxRetries: 0 });
		}
	});

	it('lists reached goals after the unreached ones', async () => {
		const reached = row({ achievedAt: new Date(), currentScore: 3100 });
		const open = row();
		goalsDb.getScoreGoalRows.mockResolvedValue([reached, open]);
		const digest = await buildGoalDigest('u1', { compare: 'this-week', now });
		expect(digest.goals.map((g) => g.characterName)).toEqual([
			open.characterName,
			reached.characterName
		]);
	});

	it('looks up the first goal before the others, so they share the cached season', async () => {
		goalsDb.getScoreGoalRows.mockResolvedValue([row(), row(), row()]);
		let resolveFirst: (value: unknown) => void = () => {};
		runs.checkCharacter.mockImplementationOnce(
			() => new Promise((resolve) => (resolveFirst = resolve))
		);
		const pending = buildGoalDigest('u1', { compare: 'this-week', now });
		await vi.waitFor(() => expect(runs.checkCharacter).toHaveBeenCalledTimes(1));
		await Promise.resolve();
		expect(runs.checkCharacter).toHaveBeenCalledTimes(1);
		resolveFirst(found(2850));
		await pending;
		expect(runs.checkCharacter).toHaveBeenCalledTimes(3);
	});

	it("gives the realm's proper name", async () => {
		goalsDb.getScoreGoalRows.mockResolvedValue([row({ realm: 'kelthuzad', region: 'us' })]);
		const digest = await buildGoalDigest('u1', { compare: 'this-week', now });
		expect(digest.goals[0].realmName).toBe("Kel'Thuzad");
	});

	it("takes the gain from the character's week row for the compared week", async () => {
		goalsDb.getScoreGoalRows.mockResolvedValue([row()]);
		snapshots.getCharacterWeeks.mockResolvedValue([
			{ weekStart: thisWeek, baselineScore: 2830, endScore: 2850 },
			{ weekStart: lastWeek, baselineScore: 2760, endScore: 2830 }
		]);
		const thisWeekDigest = await buildGoalDigest('u1', { compare: 'this-week', now });
		expect(thisWeekDigest.goals[0]).toMatchObject({ gain: 20, gainLabel: 'this week' });
		const lastWeekDigest = await buildGoalDigest('u1', { compare: 'last-week', now });
		expect(lastWeekDigest.goals[0]).toMatchObject({ gain: 70, gainLabel: 'last week' });
		expect(goalsDb.getGoalWeek).not.toHaveBeenCalled();
	});

	it("falls back to the goal's own week rows, ending last week at its last stored score", async () => {
		goalsDb.getScoreGoalRows.mockResolvedValue([row()]);
		// Last week went 2700 → 2760; 90 more were gained since the reset.
		goalsDb.getGoalWeek.mockResolvedValue({
			baselineScore: 2700,
			baselineAt: lastWeek,
			endScore: 2760
		});
		const digest = await buildGoalDigest('u1', { compare: 'last-week', now });
		expect(goalsDb.getGoalWeek).toHaveBeenCalledWith(expect.any(Number), lastWeek);
		expect(digest.goals[0].gain).toBe(60);

		// This week ends at the score just looked up.
		goalsDb.getGoalWeek.mockResolvedValue({
			baselineScore: 2760,
			baselineAt: thisWeek,
			endScore: 2850
		});
		const mid = await buildGoalDigest('u1', { compare: 'this-week', now });
		expect(mid.goals[0].gain).toBe(90);
	});

	it('records the fresh score and plans the keys to the target', async () => {
		const goal = row();
		goalsDb.getScoreGoalRows.mockResolvedValue([goal]);
		const digest = await buildGoalDigest('u1', { compare: 'this-week', now });
		expect(goalsDb.recordGoalScore).toHaveBeenCalledWith(goal, 2850, now);
		expect(digest.goals[0].score).toBe(2850);
		expect(digest.goals[0].plan).not.toBeNull();
	});

	it('shows the stored score with no plan when the lookup fails', async () => {
		goalsDb.getScoreGoalRows.mockResolvedValue([row({ currentScore: 2790 })]);
		runs.checkCharacter.mockResolvedValue({ status: 'error' });
		const digest = await buildGoalDigest('u1', { compare: 'this-week', now });
		expect(digest.goals[0]).toMatchObject({ score: 2790, gain: null, plan: null });
		expect(goalsDb.recordGoalScore).not.toHaveBeenCalled();
	});

	it('still answers when storing the score fails', async () => {
		goalsDb.getScoreGoalRows.mockResolvedValue([row()]);
		goalsDb.recordGoalScore.mockRejectedValue(new Error('db down'));
		const digest = await buildGoalDigest('u1', { compare: 'this-week', now });
		expect(digest.goals[0]).toMatchObject({ score: 2850, gain: null });
	});

	it('looks nothing up when there are no goals', async () => {
		goalsDb.getScoreGoalRows.mockResolvedValue([]);
		expect(await buildGoalDigest('u1', { compare: 'this-week', now })).toEqual({
			goals: [],
			total: 0,
			lookups: 0
		});
		expect(runs.checkCharacter).not.toHaveBeenCalled();
	});

	it('counts its lookups, and marks a Battle.net failure apart from a missing character', async () => {
		goalsDb.getScoreGoalRows.mockResolvedValue([row(), row(), row()]);
		runs.checkCharacter
			.mockResolvedValueOnce(found(2850))
			.mockResolvedValueOnce({ status: 'none' })
			.mockResolvedValueOnce({ status: 'error' });
		const digest = await buildGoalDigest('u1', { compare: 'this-week', now });
		expect(digest.lookups).toBe(3);
		expect(digest.goals.map((g) => g.lookupFailed)).toEqual([false, false, true]);
	});

	it('tries no other goal once the first lookup fails', async () => {
		goalsDb.getScoreGoalRows.mockResolvedValue([row(), row(), row({ realm: 'kelthuzad' })]);
		runs.checkCharacter.mockResolvedValue({ status: 'error' });
		const digest = await buildGoalDigest('u1', { compare: 'last-week', now });
		expect(runs.checkCharacter).toHaveBeenCalledTimes(1);
		expect(digest.lookups).toBe(1);
		expect(digest.goals).toHaveLength(3);
		expect(digest.goals.every((g) => g.lookupFailed && g.plan === null)).toBe(true);
		expect(digest.goals[2]).toMatchObject({ score: 2800, gainLabel: 'last week' });
	});

	it('looks nothing up when more goals would be looked up than the caller allows', async () => {
		goalsDb.getScoreGoalRows.mockResolvedValue([row(), row(), row()]);
		const over = await buildGoalDigest('u1', { compare: 'last-week', maxLookups: 2, now });
		expect(over).toEqual({ goals: [], total: 3, lookups: 0, overBudget: true });
		expect(runs.checkCharacter).not.toHaveBeenCalled();

		const fits = await buildGoalDigest('u1', { compare: 'last-week', maxLookups: 3, now });
		expect(fits.overBudget).toBeUndefined();
		expect(fits.lookups).toBe(3);
	});

	it("keeps a goal's unexpected failure on its own line", async () => {
		goalsDb.getScoreGoalRows.mockResolvedValue([row(), row({ currentScore: 2700 })]);
		runs.checkCharacter
			.mockResolvedValueOnce(found(2850))
			.mockRejectedValueOnce(new Error('unexpected'));
		const digest = await buildGoalDigest('u1', { compare: 'this-week', now });
		expect(digest.goals[0]).toMatchObject({ score: 2850, lookupFailed: false });
		expect(digest.goals[1]).toMatchObject({ score: 2700, plan: null, lookupFailed: true });
	});

	it('throws when the goals cannot be read, before any lookup', async () => {
		goalsDb.getScoreGoalRows.mockRejectedValue(new Error('db down'));
		await expect(buildGoalDigest('u1', { compare: 'this-week', now })).rejects.toThrow('db down');
		expect(runs.checkCharacter).not.toHaveBeenCalled();
	});
});
