import { beforeEach, expect, it, vi } from 'vitest';
import { replaceState } from '$app/navigation';
import { latestUrl, replaceUrl } from '../replaceUrl';

beforeEach(() => window.history.replaceState(null, '', '/rating-calculator?score=3000'));

it('keeps both changes when two parts of a page write the address at once', async () => {
	// As SvelteKit does it: the address changes a moment after the call.
	vi.mocked(replaceState).mockImplementation(async (url) => {
		await Promise.resolve();
		window.history.replaceState(null, '', url);
	});
	const calculator = latestUrl();
	calculator.searchParams.set('score', '3200');
	const first = replaceUrl(calculator);

	const planner = latestUrl();
	planner.searchParams.append('m', 'us:test-realm:testchar');
	const second = replaceUrl(planner);

	await Promise.all([first, second]);
	const params = new URLSearchParams(window.location.search);
	expect(params.get('score')).toBe('3200');
	expect(params.get('m')).toBe('us:test-realm:testchar');
});

it('goes back to the real address after a refused change', async () => {
	vi.mocked(replaceState).mockRejectedValueOnce(new Error('router not started'));
	await expect(replaceUrl('/rating-calculator?score=1')).rejects.toThrow('router not started');
	expect(latestUrl().search).toBe('?score=3000');
});
