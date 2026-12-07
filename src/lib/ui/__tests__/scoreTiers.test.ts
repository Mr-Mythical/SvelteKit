import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from '$app/state';
import type { ScoreTiers } from '$lib/calculations/scoreColor';
import { currentScoreTiers, loadMissingScoreTiers, resetScoreTiers } from '../scoreTiers.svelte';

const tiers: ScoreTiers = [
	[3000, '256ede'],
	[200, 'ffffff']
];
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
	vi.useFakeTimers();
	resetScoreTiers();
	fetchMock.mockReset();
	global.fetch = fetchMock;
});

afterEach(() => {
	delete page.data.scoreTiers;
	vi.useRealTimers();
});

describe('score colours for the page', () => {
	it('come with the page and are not asked for again', async () => {
		page.data.scoreTiers = tiers;
		await loadMissingScoreTiers();
		expect(currentScoreTiers()).toBe(tiers);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('are asked for a little later when the page came without them', async () => {
		fetchMock.mockResolvedValue(new Response(JSON.stringify(tiers)));
		const loading = loadMissingScoreTiers();
		expect(currentScoreTiers()).toBeNull();
		expect(fetchMock).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(1500);
		await loading;
		expect(fetchMock).toHaveBeenCalledWith('/api/score-tiers');
		expect(currentScoreTiers()).toEqual(tiers);
	});

	it('are asked for once more after a failure, then not again', async () => {
		fetchMock
			.mockRejectedValueOnce(new Error('offline'))
			.mockResolvedValue(new Response('{"error":"down"}', { status: 503 }));
		const loading = loadMissingScoreTiers();
		await vi.advanceTimersByTimeAsync(10_000);
		await loading;
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(currentScoreTiers()).toBeNull();

		await loadMissingScoreTiers();
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('ignore an answer that is not a colour scale', async () => {
		fetchMock.mockImplementation(async () => new Response('{"not":"tiers"}'));
		const loading = loadMissingScoreTiers();
		await vi.advanceTimersByTimeAsync(10_000);
		await loading;
		expect(currentScoreTiers()).toBeNull();
	});
});
