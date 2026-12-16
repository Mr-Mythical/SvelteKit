import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/environment', () => ({ browser: true }));

import { currentState } from '$lib/data/currentState';

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('currentState', () => {
	it('returns the saved state', async () => {
		const state = { urlParams: 'runs=AOF152BV121', timestamp: 1 };
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response(JSON.stringify(state)))
		);
		await expect(currentState.load()).resolves.toEqual(state);
	});

	it('returns null when nothing is saved or the request fails', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('null'))
		);
		await expect(currentState.load()).resolves.toBeNull();
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('', { status: 500 }))
		);
		await expect(currentState.load()).resolves.toBeNull();
	});

	it('posts the query string to save it', () => {
		const fetchMock = vi.fn(async () => new Response('{}'));
		vi.stubGlobal('fetch', fetchMock);
		currentState.save('runs=AOF152');
		expect(fetchMock).toHaveBeenCalledWith(
			'/api/current-state',
			expect.objectContaining({
				method: 'POST',
				body: JSON.stringify({ urlParams: 'runs=AOF152' })
			})
		);
	});

	it('keeps the save alive when it is sent as the page unloads', () => {
		const fetchMock = vi.fn(async () => new Response('{}'));
		vi.stubGlobal('fetch', fetchMock);
		currentState.save('runs=AOF152');
		expect(fetchMock).toHaveBeenCalledWith(
			'/api/current-state',
			expect.objectContaining({ keepalive: true })
		);
	});
});
