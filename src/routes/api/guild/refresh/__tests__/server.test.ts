import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	getGuild: vi.fn(),
	refreshGuildMembers: vi.fn(),
	logServerError: vi.fn()
}));
vi.mock('$lib/db/guilds', () => ({ getGuild: mocks.getGuild }));
vi.mock('$lib/server/guildService', () => ({ refreshGuildMembers: mocks.refreshGuildMembers }));
vi.mock('$lib/server/logger', () => ({ logServerError: mocks.logServerError }));

import { POST } from '../+server';

type Event = Parameters<typeof POST>[0];

const BROWSER =
	'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const GUILD = { region: 'eu', realm: 'tarren-mill', guild: 'example-guild' };

function call(body: unknown): Promise<Response> {
	const request = new Request('http://localhost/api/guild/refresh', {
		method: 'POST',
		headers: { 'content-type': 'application/json', 'user-agent': BROWSER },
		body: JSON.stringify(body)
	});
	return POST({ request } as unknown as Event) as Promise<Response>;
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.getGuild.mockResolvedValue({ id: 1 });
	mocks.refreshGuildMembers.mockResolvedValue({ updated: 3, failed: 0, remaining: 2 });
});

describe('POST /api/guild/refresh', () => {
	it('looks up the next batch of a stored guild', async () => {
		const response = await call(GUILD);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ updated: 3, failed: 0, remaining: 2 });
	});

	it('answers 404 for a guild nobody opened', async () => {
		mocks.getGuild.mockResolvedValue(null);
		expect((await call(GUILD)).status).toBe(404);
		expect(mocks.refreshGuildMembers).not.toHaveBeenCalled();
	});

	it('answers a database failure in the guild check in the usual shape, and logs it', async () => {
		mocks.getGuild.mockRejectedValue(new Error('connection refused'));
		const response = await call(GUILD);
		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({ error: 'Could not load this guild right now' });
		expect(mocks.logServerError).toHaveBeenCalledWith(
			'guild/refresh',
			'guild lookup failed',
			expect.any(Error)
		);
		expect(mocks.refreshGuildMembers).not.toHaveBeenCalled();
	});

	it('answers 503 when the lookups fail', async () => {
		mocks.refreshGuildMembers.mockRejectedValue(new Error('timeout'));
		expect((await call(GUILD)).status).toBe(503);
	});
});
