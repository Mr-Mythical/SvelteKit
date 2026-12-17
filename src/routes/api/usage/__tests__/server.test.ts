import { beforeEach, describe, expect, it, vi } from 'vitest';

const analytics = vi.hoisted(() => ({ recordUsageEvents: vi.fn() }));
vi.mock('$lib/db/analytics', () => analytics);
vi.mock('$lib/server/logger', () => ({
	handleApiError: (_scope: string, _error: unknown, message = 'Internal Server Error.') =>
		new Response(JSON.stringify({ error: message }), { status: 500 })
}));

import { POST } from '../+server';

type Event = Parameters<typeof POST>[0];

function call(body: unknown, origin: string | null = 'http://localhost'): Promise<Response> {
	const headers: Record<string, string> = { 'content-type': 'application/json' };
	if (origin) headers.origin = origin;
	const request = new Request('http://localhost/api/usage', {
		method: 'POST',
		headers,
		body: typeof body === 'string' ? body : JSON.stringify(body)
	});
	return POST({ request, url: new URL(request.url) } as unknown as Event) as Promise<Response>;
}

beforeEach(() => {
	vi.clearAllMocks();
	analytics.recordUsageEvents.mockResolvedValue(undefined);
});

describe('POST /api/usage', () => {
	it('records a batch of events the browser sends', async () => {
		const response = await call({
			events: [
				{ event: 'pageview', path: '/week' },
				{ event: 'sign_in_click', path: '/', label: 'header' }
			]
		});
		expect(response.status).toBe(204);
		expect(analytics.recordUsageEvents).toHaveBeenCalledWith([
			{ event: 'pageview', path: '/week', label: '' },
			{ event: 'sign_in_click', path: '/', label: 'header' }
		]);
	});

	it.each([
		'sign_in',
		'sign_up',
		'discord_command',
		'discord_link',
		'discord_reminder',
		'patreon_linked'
	])('refuses a batch holding the server-only event %s', async (event) => {
		const response = await call({
			events: [
				{ event: 'pageview', path: '/' },
				{ event, path: '/auth' }
			]
		});
		expect(response.status).toBe(400);
		expect(analytics.recordUsageEvents).not.toHaveBeenCalled();
	});

	it('refuses a request from another site', async () => {
		const response = await call(
			{ events: [{ event: 'pageview', path: '/' }] },
			'https://elsewhere.example'
		);
		expect(response.status).toBe(403);
		expect(analytics.recordUsageEvents).not.toHaveBeenCalled();
	});

	it('refuses a body that is not JSON or not a batch', async () => {
		expect((await call('{oops')).status).toBe(400);
		expect((await call({ events: [] })).status).toBe(400);
		expect((await call({ events: [{ event: 'made_up', path: '/' }] })).status).toBe(400);
		expect(analytics.recordUsageEvents).not.toHaveBeenCalled();
	});

	it('answers with a fixed message when the counters cannot be written', async () => {
		analytics.recordUsageEvents.mockRejectedValue(new Error('connection refused at db-host'));
		const response = await call({ events: [{ event: 'pageview', path: '/' }] });
		expect(response.status).toBe(500);
		expect(await response.json()).toEqual({ error: 'Failed to record usage' });
	});
});
