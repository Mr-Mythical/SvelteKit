import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { weekStartFor } from '$lib/calculations/goalPlan';

const posts = vi.hoisted(() => ({
	dueGuildPosts: vi.fn(),
	claimGuildPost: vi.fn(),
	markGuildPost: vi.fn(),
	removeGuildPost: vi.fn()
}));
const guildPost = vi.hoisted(() => ({ buildGuildWeekly: vi.fn() }));
const discord = vi.hoisted(() => ({ sendChannelMessage: vi.fn() }));

vi.mock('$lib/server/privateEnv', () => ({
	env: { DISCORD_CRON_SECRET: 'cron-secret', DISCORD_BOT_TOKEN: 'bot-token' }
}));
vi.mock('$lib/db/discordGuildPosts', () => posts);
vi.mock('$lib/server/discord/guildPost', () => guildPost);
vi.mock('$lib/server/discord/api', async (original) => ({
	...(await original<typeof import('$lib/server/discord/api')>()),
	sendChannelMessage: discord.sendChannelMessage
}));
vi.mock('$lib/server/logger', () => ({
	logServerWarn: vi.fn(),
	logServerError: vi.fn(),
	handleApiError: (_scope: string, _error: unknown, message: string) =>
		new Response(JSON.stringify({ error: message }), { status: 500 })
}));

import { POST } from '../+server';

type Event = Parameters<typeof POST>[0];

const NOW = new Date('2026-12-09T10:00:00Z');
const weekStart = weekStartFor('eu', NOW);
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const lastWeek = new Date(weekStart.getTime() - WEEK_MS);

function post(n: number, lastError: string | null = null) {
	return {
		channelId: `c${n}`,
		discordGuildId: 's1',
		key: { region: 'eu', realm: 'tarren-mill', slug: `lantern-circle-${n}` },
		lastPostedWeek: lastWeek,
		lastError
	};
}

async function call(query = 'region=eu') {
	const request = new Request(`http://localhost/api/discord/guild-weekly?${query}`, {
		method: 'POST',
		headers: { authorization: 'Bearer cron-secret' }
	});
	const response = await POST({ request, url: new URL(request.url) } as unknown as Event);
	return { status: response.status, body: await response.json() };
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
	posts.markGuildPost.mockResolvedValue(undefined);
	posts.claimGuildPost.mockReset().mockResolvedValue(true);
	posts.removeGuildPost.mockResolvedValue(null);
	guildPost.buildGuildWeekly.mockResolvedValue({ content: 'leaderboard' });
	discord.sendChannelMessage.mockResolvedValue({ ok: true, status: 200 });
});

afterEach(() => vi.useRealTimers());

describe('POST /api/discord/guild-weekly', () => {
	it('claims each channel for the week before posting, so a post is never sent twice', async () => {
		posts.dueGuildPosts.mockResolvedValue([post(1)]);
		const order: string[] = [];
		posts.claimGuildPost.mockImplementation(async (id: string) => {
			order.push(`claim ${id}`);
			return true;
		});
		discord.sendChannelMessage.mockImplementation(async (_t: string, id: string) => {
			order.push(`send ${id}`);
			return { ok: true, status: 200 };
		});
		const { body } = await call();
		expect(order).toEqual(['claim c1', 'send c1']);
		expect(posts.claimGuildPost).toHaveBeenCalledWith('c1', weekStart);
		expect(body).toMatchObject({ posted: 1, failed: 0, remaining: false });
	});

	it('skips a channel another call has already claimed', async () => {
		posts.dueGuildPosts.mockResolvedValue([post(1), post(2)]);
		posts.claimGuildPost.mockResolvedValueOnce(false);
		const { body } = await call();
		expect(discord.sendChannelMessage).toHaveBeenCalledTimes(1);
		expect(discord.sendChannelMessage.mock.calls[0][1]).toBe('c2');
		expect(body).toMatchObject({ posted: 1, failed: 0, retryLater: false });
	});

	it('keeps the error when Discord refuses for good', async () => {
		posts.dueGuildPosts.mockResolvedValue([post(1), post(2)]);
		discord.sendChannelMessage.mockResolvedValueOnce({ ok: false, status: 400 });
		const { body } = await call();
		expect(posts.markGuildPost).toHaveBeenCalledWith('c1', weekStart, 'http_400');
		expect(posts.removeGuildPost).not.toHaveBeenCalled();
		expect(body).toMatchObject({ posted: 1, failed: 1, removed: 0, retryLater: false });
	});

	it.each([403, 404])(
		'stops the post of a channel Discord answers %i for, without failing the run',
		async (status) => {
			posts.dueGuildPosts.mockResolvedValue([post(1), post(2)]);
			discord.sendChannelMessage.mockResolvedValueOnce({ ok: false, status });
			const { body } = await call();
			expect(posts.removeGuildPost).toHaveBeenCalledWith('c1');
			expect(posts.removeGuildPost).toHaveBeenCalledTimes(1);
			// The next channel is still posted to.
			expect(discord.sendChannelMessage).toHaveBeenCalledTimes(2);
			expect(body).toMatchObject({ posted: 1, failed: 0, removed: 1, retryLater: false });
		}
	);

	it('marks the week and counts a failure when the post cannot be stopped', async () => {
		posts.dueGuildPosts.mockResolvedValue([post(1)]);
		discord.sendChannelMessage.mockResolvedValueOnce({ ok: false, status: 403 });
		posts.removeGuildPost.mockRejectedValueOnce(new Error('db down'));
		const { body } = await call();
		expect(posts.markGuildPost).toHaveBeenLastCalledWith('c1', weekStart, 'http_403');
		expect(body).toMatchObject({ failed: 1, removed: 0 });
	});

	it('gives a channel one more try on the next scheduled call after a brief failure', async () => {
		posts.dueGuildPosts.mockResolvedValue([post(1), post(2), post(3)]);
		discord.sendChannelMessage.mockResolvedValueOnce({ ok: false, status: 502 });
		const { body } = await call('region=eu&limit=2');
		expect(posts.markGuildPost).toHaveBeenCalledWith('c1', lastWeek, 'retry_http_502');
		expect(discord.sendChannelMessage).toHaveBeenCalledTimes(2);
		expect(body).toMatchObject({ posted: 1, failed: 0, retryLater: true, remaining: false });
	});

	it('gives up for the week when the second try fails too', async () => {
		posts.dueGuildPosts.mockResolvedValue([post(1, 'retry_http_502')]);
		discord.sendChannelMessage.mockResolvedValueOnce({ ok: false, status: 503 });
		const { body } = await call();
		expect(posts.markGuildPost).toHaveBeenLastCalledWith('c1', weekStart, 'http_503');
		expect(body).toMatchObject({ failed: 1 });
	});

	it('a channel never posted to before is due again after a brief failure', async () => {
		posts.dueGuildPosts.mockResolvedValue([{ ...post(1), lastPostedWeek: null }]);
		discord.sendChannelMessage.mockRejectedValueOnce(new Error('network'));
		await call();
		expect(posts.markGuildPost).toHaveBeenLastCalledWith('c1', lastWeek, 'retry_http_0');
	});

	it('stops at a rate limit', async () => {
		posts.dueGuildPosts.mockResolvedValue([post(1), post(2)]);
		discord.sendChannelMessage.mockResolvedValueOnce({ ok: false, status: 429 });
		const { body } = await call();
		expect(discord.sendChannelMessage).toHaveBeenCalledTimes(1);
		expect(body).toMatchObject({ retryLater: true, remaining: false });
	});

	it('posts nothing when the claim cannot be written, and answers anyway', async () => {
		posts.dueGuildPosts.mockResolvedValue([post(1), post(2)]);
		posts.claimGuildPost.mockRejectedValueOnce(new Error('db down'));
		const { status, body } = await call();
		expect(status).toBe(200);
		expect(discord.sendChannelMessage).not.toHaveBeenCalled();
		expect(body).toMatchObject({ posted: 0, retryLater: true, remaining: false });
	});

	it('stops the post of a guild that is gone, and marks one whose message fails to build', async () => {
		posts.dueGuildPosts.mockResolvedValue([post(1), post(2)]);
		guildPost.buildGuildWeekly
			.mockResolvedValueOnce(null)
			.mockRejectedValueOnce(new Error('db down'));
		const { body } = await call();
		expect(posts.removeGuildPost).toHaveBeenCalledWith('c1');
		expect(posts.markGuildPost).toHaveBeenCalledWith('c2', weekStart, 'failed');
		expect(discord.sendChannelMessage).not.toHaveBeenCalled();
		expect(body).toMatchObject({ failed: 1, removed: 1 });
	});

	it('asks to be called again while more channels are due', async () => {
		posts.dueGuildPosts.mockResolvedValue([post(1), post(2), post(3)]);
		const { body } = await call('region=eu&limit=2');
		expect(body).toMatchObject({ posted: 2, remaining: true });
	});
});
