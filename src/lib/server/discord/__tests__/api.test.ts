import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	editOriginalResponse,
	isRetryableDiscordStatus,
	sendChannelMessage,
	sendDirectMessage
} from '../api';

const fetchMock = vi.fn<typeof fetch>();

function answer(status: number, body: unknown = {}) {
	return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
}

function sentBodies(): Record<string, unknown>[] {
	return fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
}

function sentHeaders(): Record<string, string>[] {
	return fetchMock.mock.calls.map(([, init]) => init?.headers as Record<string, string>);
}

beforeEach(() => {
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

describe('Discord requests', () => {
	it('never let message text ping anyone, and name the bot', async () => {
		fetchMock.mockImplementation(async (url) =>
			String(url).endsWith('/users/@me/channels') ? answer(200, { id: 'dm-1' }) : answer(200)
		);
		const message = { content: '@everyone look' };
		await editOriginalResponse('app', 'token', message);
		await sendDirectMessage('bot', 'user-1', message);
		await sendChannelMessage('bot', 'channel-1', message);

		const messages = sentBodies().filter((body) => 'content' in body);
		expect(messages).toHaveLength(3);
		for (const body of messages) expect(body.allowed_mentions).toEqual({ parse: [] });
		for (const headers of sentHeaders()) {
			expect(headers['User-Agent']).toMatch(/^DiscordBot \(https:\/\/mrmythical\.com, [\d.]+\)$/);
		}
	});

	it('give every call a time limit, so a hung Discord call cannot hold a job', async () => {
		fetchMock.mockImplementation(async (url) =>
			String(url).endsWith('/users/@me/channels') ? answer(200, { id: 'dm-1' }) : answer(200)
		);
		await editOriginalResponse('app', 'token', { content: 'x' });
		await sendDirectMessage('bot', 'user-1', { content: 'x' });
		await sendChannelMessage('bot', 'channel-1', { content: 'x' });
		expect(fetchMock).toHaveBeenCalledTimes(4);
		for (const [, init] of fetchMock.mock.calls) {
			expect(init?.signal).toBeInstanceOf(AbortSignal);
		}
	});

	it('send the bot token only on bot calls', async () => {
		fetchMock.mockResolvedValue(answer(200));
		await editOriginalResponse('app', 'token', { content: 'x' });
		await sendChannelMessage('bot', 'channel-1', { content: 'x' });
		const [webhook, bot] = sentHeaders();
		expect(webhook.Authorization).toBeUndefined();
		expect(bot.Authorization).toBe('Bot bot');
	});
});

describe('editOriginalResponse', () => {
	it("returns Discord's status and the start of its error", async () => {
		fetchMock.mockResolvedValue(answer(404, { message: 'Unknown Webhook', code: 10015 }));
		const result = await editOriginalResponse('app', 'token', { content: 'x' });
		expect(result).toMatchObject({ ok: false, status: 404 });
		expect(result.detail).toContain('Unknown Webhook');
	});
});

describe('sendDirectMessage', () => {
	it('opens the DM channel, then posts to it', async () => {
		fetchMock.mockResolvedValueOnce(answer(200, { id: 'dm-1' })).mockResolvedValueOnce(answer(200));
		expect(await sendDirectMessage('bot', 'user-1', { content: 'hi' })).toEqual({
			ok: true,
			status: 200
		});
		expect(String(fetchMock.mock.calls[1][0])).toContain('/channels/dm-1/messages');
	});

	it('gives the status of the step that failed', async () => {
		fetchMock.mockResolvedValueOnce(answer(429, { retry_after: 1 }));
		expect(await sendDirectMessage('bot', 'user-1', { content: 'hi' })).toMatchObject({
			ok: false,
			status: 429
		});
		expect(fetchMock).toHaveBeenCalledTimes(1);

		fetchMock
			.mockResolvedValueOnce(answer(200, { id: 'dm-1' }))
			.mockResolvedValueOnce(answer(403, { message: 'Cannot send messages to this user' }));
		expect(await sendDirectMessage('bot', 'user-1', { content: 'hi' })).toMatchObject({
			ok: false,
			status: 403
		});
	});
});

describe('isRetryableDiscordStatus', () => {
	it('retries rate limits, outages and no answer, not refusals', () => {
		for (const status of [0, 429, 500, 502, 503])
			expect(isRetryableDiscordStatus(status)).toBe(true);
		for (const status of [400, 401, 403, 404]) expect(isRetryableDiscordStatus(status)).toBe(false);
	});
});
