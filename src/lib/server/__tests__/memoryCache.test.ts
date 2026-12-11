import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	memoryCacheDelete,
	memoryCacheGetOrSet,
	memoryCacheSet,
	memoryCacheSize
} from '../memoryCache';

afterEach(() => vi.useRealTimers());

describe('memoryCacheGetOrSet', () => {
	it('keeps a newer fetch shared after an older, slow one finishes', async () => {
		vi.useFakeTimers();
		let releaseSlow!: (value: string) => void;
		const slow = memoryCacheGetOrSet(
			'race',
			1000,
			() => new Promise<string>((r) => (releaseSlow = r))
		);
		vi.advanceTimersByTime(31_000);
		let releaseNew!: (value: string) => void;
		const fetchNew = vi.fn(() => new Promise<string>((r) => (releaseNew = r)));
		const second = memoryCacheGetOrSet('race', 1000, fetchNew);

		releaseSlow('old');
		await slow;
		memoryCacheDelete('race');
		// The newer fetch is still the one in flight: no third fetch starts.
		const third = memoryCacheGetOrSet('race', 1000, fetchNew);
		expect(fetchNew).toHaveBeenCalledTimes(1);
		releaseNew('new');
		expect(await second).toBe('new');
		expect(await third).toBe('new');
	});

	it('does not keep a fetcher that fails at once', async () => {
		await expect(
			memoryCacheGetOrSet('boom', 1000, () => {
				throw new Error('boom');
			})
		).rejects.toThrow('boom');
		expect(await memoryCacheGetOrSet('boom', 1000, async () => 'ok')).toBe('ok');
	});
});

describe('memoryCacheSet', () => {
	it('drops expired entries once there are many', () => {
		vi.useFakeTimers();
		for (let i = 0; i < 600; i++) memoryCacheSet(`user:${i}`, i, 1000);
		vi.advanceTimersByTime(2000);
		memoryCacheSet('fresh', 1, 1000);
		expect(memoryCacheSize()).toBeLessThan(10);
	});
});
