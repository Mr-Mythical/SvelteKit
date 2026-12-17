import { afterEach, describe, expect, it, vi } from 'vitest';

/** The request in progress, as getRequestEvent() reports it; null outside one. */
const request = vi.hoisted(() => ({ locals: null as object | null }));
vi.mock('$app/server', () => ({
	getRequestEvent: () => {
		if (!request.locals) throw new Error('no request');
		return { locals: request.locals };
	}
}));

import {
	memoryCacheDelete,
	memoryCacheGetOrSet,
	memoryCacheSet,
	memoryCacheSize
} from '../memoryCache';

afterEach(() => {
	vi.useRealTimers();
	request.locals = null;
});

describe('memoryCacheGetOrSet', () => {
	it('shares an in-flight load within a request, not across requests', async () => {
		const a = {};
		const b = {};
		let releaseA!: (value: string) => void;
		const fetchA = vi.fn(() => new Promise<string>((r) => (releaseA = r)));
		request.locals = a;
		const first = memoryCacheGetOrSet('per-request', 1000, fetchA);
		const sameRequest = memoryCacheGetOrSet('per-request', 1000, fetchA);
		expect(fetchA).toHaveBeenCalledTimes(1);

		// Another request does not wait on A's load, which A's visitor could cancel.
		request.locals = b;
		const fetchB = vi.fn(async () => 'from b');
		expect(await memoryCacheGetOrSet('per-request', 1000, fetchB)).toBe('from b');
		expect(fetchB).toHaveBeenCalledTimes(1);

		// Settled values are shared by every request.
		request.locals = {};
		const fetchC = vi.fn(async () => 'from c');
		expect(await memoryCacheGetOrSet('per-request', 1000, fetchC)).toBe('from b');
		expect(fetchC).not.toHaveBeenCalled();

		releaseA('from a');
		expect(await first).toBe('from a');
		expect(await sameRequest).toBe('from a');
		memoryCacheDelete('per-request');
	});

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
