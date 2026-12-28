import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { weekStartFor } from '$lib/calculations/goalPlan';

const links = vi.hoisted(() => ({
	getUsersDueReminder: vi.fn(),
	markReminderSent: vi.fn(),
	claimReminder: vi.fn(),
	releaseReminder: vi.fn()
}));
const analytics = vi.hoisted(() => ({ recordUsageEvents: vi.fn() }));
const digest = vi.hoisted(() => ({ buildGoalDigest: vi.fn(), DIGEST_MAX_GOALS: 5 }));
const discord = vi.hoisted(() => ({ sendDirectMessage: vi.fn() }));

vi.mock('$lib/server/privateEnv', () => ({
	env: { DISCORD_CRON_SECRET: 'cron-secret', DISCORD_BOT_TOKEN: 'bot-token' }
}));
vi.mock('$lib/db/discordLinks', () => links);
vi.mock('$lib/db/analytics', () => analytics);
vi.mock('$lib/server/discord/digest', () => digest);
vi.mock('$lib/server/discord/api', async (original) => ({
	...(await original<typeof import('$lib/server/discord/api')>()),
	sendDirectMessage: discord.sendDirectMessage
}));
vi.mock('$lib/server/logger', () => ({
	logServerWarn: vi.fn(),
	logServerError: vi.fn(),
	handleApiError: (_scope: string, _error: unknown, message: string) =>
		new Response(JSON.stringify({ error: message }), { status: 500 })
}));

import { POST } from '../+server';

type Event = Parameters<typeof POST>[0];

// A few hours after the EU reset, inside the day the messages go out in.
const NOW = new Date('2026-12-09T10:00:00Z');
const weekStart = weekStartFor('eu', NOW);

function user(n: number) {
	return { userId: `u${n}`, discordUserId: `d${n}`, remindersEnabled: true };
}

function goal(name = 'brindlewick') {
	return {
		characterName: name,
		realm: 'tarren-mill',
		region: 'eu',
		score: 2800,
		targetScore: 3000,
		gain: 20,
		gainLabel: 'last week',
		plan: null
	};
}

function digestOf(count: number, total = count) {
	return { goals: Array.from({ length: count }, () => goal()), total, lookups: count };
}

/** Like the real digest: nothing is looked up when the goals pass `maxLookups`. */
function digestWith(count: number) {
	return async (_userId: string, options: { maxLookups?: number }) =>
		options.maxLookups !== undefined && count > options.maxLookups
			? { goals: [], total: count, lookups: 0, overBudget: true }
			: digestOf(count);
}

/** A digest whose every Battle.net lookup failed. */
function failedDigest(count = 1) {
	const digest = digestOf(count);
	return {
		...digest,
		goals: digest.goals.map((g) => ({ ...g, gain: null, lookupFailed: true }))
	};
}

async function call(query = 'region=eu') {
	const request = new Request(`http://localhost/api/discord/weekly?${query}`, {
		method: 'POST',
		headers: { authorization: 'Bearer cron-secret' }
	});
	const url = new URL(request.url);
	const response = await POST({ request, url } as unknown as Event);
	return { status: response.status, body: await response.json() };
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
	links.markReminderSent.mockResolvedValue(undefined);
	links.claimReminder.mockReset().mockResolvedValue(true);
	links.releaseReminder.mockReset().mockResolvedValue(true);
	analytics.recordUsageEvents.mockResolvedValue(undefined);
	// Reset, not just cleared, so a test's unused one-off answers don't leak.
	digest.buildGoalDigest.mockReset().mockResolvedValue(digestOf(1));
	discord.sendDirectMessage.mockReset().mockResolvedValue({ ok: true, status: 200 });
});

afterEach(() => vi.useRealTimers());

describe('POST /api/discord/weekly', () => {
	it('claims each user for the week before sending, so a message is never sent twice', async () => {
		links.getUsersDueReminder.mockResolvedValue([user(1), user(2)]);
		const order: string[] = [];
		links.claimReminder.mockImplementation(async (id: string) => {
			order.push(`claim ${id}`);
			return true;
		});
		discord.sendDirectMessage.mockImplementation(async (_t: string, id: string) => {
			order.push(`send ${id}`);
			return { ok: true, status: 200 };
		});
		const { status, body } = await call();
		expect(status).toBe(200);
		expect(order).toEqual(['claim u1', 'send d1', 'claim u2', 'send d2']);
		expect(links.claimReminder).toHaveBeenCalledWith('u1', weekStart, NOW);
		expect(body).toMatchObject({ processed: 2, sent: 2, remaining: false, retryLater: false });
		expect(analytics.recordUsageEvents.mock.calls[0][0]).toHaveLength(2);
	});

	it('skips a user another call has already claimed', async () => {
		links.getUsersDueReminder.mockResolvedValue([user(1), user(2)]);
		links.claimReminder.mockResolvedValueOnce(false);
		const { body } = await call();
		expect(discord.sendDirectMessage).toHaveBeenCalledTimes(1);
		expect(discord.sendDirectMessage.mock.calls[0][1]).toBe('d2');
		expect(links.releaseReminder).not.toHaveBeenCalled();
		expect(body).toMatchObject({ sent: 1, retryLater: false });
	});

	it('looks the goals up with retries off', async () => {
		links.getUsersDueReminder.mockResolvedValue([user(1)]);
		await call();
		expect(digest.buildGoalDigest).toHaveBeenCalledWith(
			'u1',
			expect.objectContaining({ maxRetries: 0 })
		);
	});

	it('says how many goals the message leaves out', async () => {
		links.getUsersDueReminder.mockResolvedValue([user(1)]);
		digest.buildGoalDigest.mockResolvedValue(digestOf(5, 7));
		await call();
		const [, , message] = discord.sendDirectMessage.mock.calls[0];
		expect(message.content).toContain('And 2 more goals on the site.');
	});

	it('keeps the claim when Discord refuses for good', async () => {
		links.getUsersDueReminder.mockResolvedValue([user(1), user(2)]);
		discord.sendDirectMessage.mockResolvedValueOnce({ ok: false, status: 403 });
		const { body } = await call();
		expect(links.claimReminder).toHaveBeenCalledTimes(2);
		expect(links.releaseReminder).not.toHaveBeenCalled();
		expect(body).toMatchObject({ sent: 1, undelivered: 1 });
	});

	it('gives the claim back after a brief failure and goes on to the next user', async () => {
		links.getUsersDueReminder.mockResolvedValue([user(1), user(2)]);
		discord.sendDirectMessage.mockResolvedValueOnce({ ok: false, status: 502 });
		const { body } = await call();
		expect(links.releaseReminder).toHaveBeenCalledWith('u1', weekStart, NOW);
		expect(discord.sendDirectMessage).toHaveBeenCalledTimes(2);
		expect(body).toMatchObject({ sent: 1, retryLater: false });
	});

	it('goes on when giving a claim back fails', async () => {
		links.getUsersDueReminder.mockResolvedValue([user(1), user(2)]);
		discord.sendDirectMessage.mockResolvedValueOnce({ ok: false, status: 502 });
		links.releaseReminder.mockRejectedValueOnce(new Error('db down'));
		const { status, body } = await call();
		expect(status).toBe(200);
		expect(body).toMatchObject({ sent: 1, postponed: 1 });
	});

	it('stops at a rate limit and waits for the next scheduled call', async () => {
		links.getUsersDueReminder.mockResolvedValue([user(1), user(2), user(3)]);
		discord.sendDirectMessage.mockResolvedValueOnce({ ok: false, status: 429 });
		const { body } = await call('region=eu&limit=2');
		expect(links.releaseReminder).toHaveBeenLastCalledWith('u1', weekStart, NOW);
		expect(discord.sendDirectMessage).toHaveBeenCalledTimes(1);
		expect(body).toMatchObject({ processed: 1, sent: 0, retryLater: true, remaining: false });
	});

	it('stops after two brief failures in a row, and treats a thrown send as one', async () => {
		links.getUsersDueReminder.mockResolvedValue([user(1), user(2), user(3)]);
		discord.sendDirectMessage
			.mockRejectedValueOnce(new Error('network'))
			.mockResolvedValueOnce({ ok: false, status: 503 });
		const { body } = await call();
		expect(discord.sendDirectMessage).toHaveBeenCalledTimes(2);
		expect(links.releaseReminder).toHaveBeenCalledWith('u1', weekStart, NOW);
		expect(links.releaseReminder).toHaveBeenCalledWith('u2', weekStart, NOW);
		expect(body).toMatchObject({ processed: 2, retryLater: true, remaining: false });
	});

	it('sends nothing when the claim cannot be written', async () => {
		links.getUsersDueReminder.mockResolvedValue([user(1), user(2)]);
		links.claimReminder.mockRejectedValueOnce(new Error('db down'));
		const { status, body } = await call();
		expect(status).toBe(200);
		expect(discord.sendDirectMessage).not.toHaveBeenCalled();
		expect(body).toMatchObject({ sent: 0, retryLater: true, remaining: false });
	});

	it('stops taking users before the subrequest budget could run out', async () => {
		links.getUsersDueReminder.mockResolvedValue([1, 2, 3, 4, 5].map(user));
		// Five goals: up to 10 Battle.net requests with retries off, and 2 to Discord.
		digest.buildGoalDigest.mockImplementation(digestWith(5));
		const { body } = await call();
		expect(body).toMatchObject({ processed: 3, sent: 3, remaining: true });
		// The fourth user is asked only for what is left, and nothing is looked up.
		expect(digest.buildGoalDigest).toHaveBeenLastCalledWith(
			'u4',
			expect.objectContaining({ maxLookups: 1 })
		);
		expect(links.claimReminder).not.toHaveBeenCalledWith(
			'u4',
			expect.anything(),
			expect.anything()
		);
		expect(links.markReminderSent).not.toHaveBeenCalledWith('u4', expect.anything());

		// Users with one goal each fit a whole batch: 10 × (2 + 2) = 40.
		vi.clearAllMocks();
		digest.buildGoalDigest.mockImplementation(digestWith(1));
		links.getUsersDueReminder.mockResolvedValue(Array.from({ length: 11 }, (_, i) => user(i)));
		const light = await call();
		expect(light.body).toMatchObject({ processed: 10, sent: 10, remaining: true });
		expect(digest.buildGoalDigest).toHaveBeenCalledTimes(10);
	});

	it('gives the first user a full digest, and fills the rest of the budget', async () => {
		links.getUsersDueReminder.mockResolvedValue([user(1), user(2), user(3)]);
		digest.buildGoalDigest
			.mockImplementationOnce(digestWith(5))
			.mockImplementationOnce(digestWith(1))
			.mockImplementationOnce(digestWith(1));
		const { body } = await call();
		expect(digest.buildGoalDigest.mock.calls[0][1]).toMatchObject({ maxLookups: 5 });
		// 12 for the first user, then 4 for each of the others.
		expect(body).toMatchObject({ processed: 3, sent: 3, remaining: false });
	});

	it('marks users with nothing to send', async () => {
		links.getUsersDueReminder.mockResolvedValue([user(1)]);
		digest.buildGoalDigest.mockResolvedValueOnce({ goals: [], total: 0, lookups: 0 });
		const { body } = await call();
		expect(discord.sendDirectMessage).not.toHaveBeenCalled();
		expect(links.markReminderSent).toHaveBeenCalledWith('u1', NOW);
		expect(body).toMatchObject({ processed: 1, sent: 0 });
	});

	it('leaves a user whose goals cannot be read due, and stops after two in a row', async () => {
		links.getUsersDueReminder.mockResolvedValue([user(1), user(2), user(3)]);
		digest.buildGoalDigest.mockRejectedValueOnce(new Error('db down'));
		const once = await call();
		expect(links.markReminderSent).not.toHaveBeenCalledWith('u1', expect.anything());
		expect(links.claimReminder).not.toHaveBeenCalledWith(
			'u1',
			expect.anything(),
			expect.anything()
		);
		// The next user still gets their message.
		expect(discord.sendDirectMessage).toHaveBeenCalledTimes(2);
		expect(once.body).toMatchObject({ processed: 3, sent: 2, postponed: 1, retryLater: false });

		vi.clearAllMocks();
		digest.buildGoalDigest
			.mockRejectedValueOnce(new Error('db down'))
			.mockRejectedValueOnce(new Error('db down'));
		const twice = await call();
		expect(links.markReminderSent).not.toHaveBeenCalled();
		expect(links.claimReminder).not.toHaveBeenCalled();
		expect(discord.sendDirectMessage).not.toHaveBeenCalled();
		expect(twice.body).toMatchObject({
			processed: 2,
			postponed: 2,
			retryLater: true,
			remaining: false
		});
	});

	it('sends nothing, and marks no one, when every Battle.net lookup failed', async () => {
		links.getUsersDueReminder.mockResolvedValue([user(1), user(2)]);
		digest.buildGoalDigest.mockResolvedValueOnce(failedDigest(2));
		const once = await call();
		expect(links.markReminderSent).not.toHaveBeenCalledWith('u1', expect.anything());
		expect(links.claimReminder).not.toHaveBeenCalledWith(
			'u1',
			expect.anything(),
			expect.anything()
		);
		expect(discord.sendDirectMessage).toHaveBeenCalledTimes(1);
		expect(discord.sendDirectMessage.mock.calls[0][1]).toBe('d2');
		expect(once.body).toMatchObject({ sent: 1, postponed: 1, retryLater: false });

		vi.clearAllMocks();
		digest.buildGoalDigest.mockResolvedValue(failedDigest());
		const twice = await call();
		expect(links.markReminderSent).not.toHaveBeenCalled();
		expect(links.claimReminder).not.toHaveBeenCalled();
		expect(discord.sendDirectMessage).not.toHaveBeenCalled();
		expect(twice.body).toMatchObject({ postponed: 2, retryLater: true, remaining: false });
	});

	it('still sends a message when only some lookups failed', async () => {
		links.getUsersDueReminder.mockResolvedValue([user(1)]);
		const mixed = digestOf(2);
		mixed.goals[1] = { ...mixed.goals[1], lookupFailed: true } as (typeof mixed.goals)[number];
		digest.buildGoalDigest.mockResolvedValueOnce(mixed);
		const { body } = await call();
		expect(links.claimReminder).toHaveBeenCalledWith('u1', weekStart, NOW);
		expect(body).toMatchObject({ sent: 1, postponed: 0 });
	});

	it('charges the season read again after failed lookups', async () => {
		links.getUsersDueReminder.mockResolvedValue(Array.from({ length: 10 }, (_, i) => user(i)));
		digest.buildGoalDigest.mockResolvedValueOnce(failedDigest()).mockImplementation(digestWith(1));
		// 2 + 3 for the failed user, then 4 a message: eight more fit in 40, not nine.
		const { body } = await call();
		expect(body).toMatchObject({ processed: 9, sent: 8, postponed: 1, remaining: true });
	});

	it('still answers with `remaining` when counting the messages fails', async () => {
		links.getUsersDueReminder.mockResolvedValue([user(1), user(2), user(3)]);
		analytics.recordUsageEvents.mockRejectedValue(new Error('db down'));
		const { status, body } = await call('region=eu&limit=2');
		expect(status).toBe(200);
		expect(body).toMatchObject({ sent: 2, remaining: true });
	});

	it('sends nothing once the first day after the reset is over', async () => {
		vi.setSystemTime(new Date('2026-12-11T10:00:00Z'));
		const { body } = await call();
		expect(links.getUsersDueReminder).not.toHaveBeenCalled();
		expect(body).toMatchObject({ sent: 0, remaining: false });
	});
});
