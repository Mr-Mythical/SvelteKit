import { describe, expect, it, vi } from 'vitest';
import { createTokenCache, STALE_REFRESH_MS } from '../tokenCacheBase';

const baseToken = (
	overrides: Partial<{ token: string; expiresIn: number; obtainedAt: number }> = {}
) => ({
	token: 'tok',
	expiresIn: 3600,
	obtainedAt: Date.now(),
	...overrides
});

describe('createTokenCache', () => {
	it('throws when readCredentials returns null', async () => {
		const get = createTokenCache({
			providerLabel: 'TestProv',
			readCredentials: () => null,
			requestToken: vi.fn()
		});
		await expect(get()).rejects.toThrow(/TestProv.*Client ID or Client Secret/);
	});

	it('caches the token across calls until it expires', async () => {
		const requestToken = vi.fn().mockResolvedValue(baseToken({ token: 'fresh' }));
		const get = createTokenCache({
			providerLabel: 'P',
			readCredentials: () => ({ clientId: 'a', clientSecret: 'b' }),
			requestToken
		});

		expect(await get()).toBe('fresh');
		expect(await get()).toBe('fresh');
		expect(await get()).toBe('fresh');
		expect(requestToken).toHaveBeenCalledTimes(1);
	});

	it('refreshes the token after expiry', async () => {
		const requestToken = vi
			.fn()
			.mockResolvedValueOnce(
				baseToken({ token: 'first', expiresIn: 1, obtainedAt: Date.now() - 5000 })
			)
			.mockResolvedValueOnce(baseToken({ token: 'second' }));
		const get = createTokenCache({
			providerLabel: 'P',
			readCredentials: () => ({ clientId: 'a', clientSecret: 'b' }),
			requestToken
		});

		expect(await get()).toBe('first');
		expect(await get()).toBe('second');
		expect(requestToken).toHaveBeenCalledTimes(2);
	});

	it('shares one in-flight refresh between concurrent callers', async () => {
		let resolveToken!: (value: ReturnType<typeof baseToken>) => void;
		const requestToken = vi.fn().mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					resolveToken = resolve;
				})
		);
		const get = createTokenCache({
			providerLabel: 'P',
			readCredentials: () => ({ clientId: 'a', clientSecret: 'b' }),
			requestToken
		});

		const p1 = get();
		const p2 = get();
		const p3 = get();
		resolveToken(baseToken({ token: 'shared' }));
		expect(await p1).toBe('shared');
		expect(await p2).toBe('shared');
		expect(await p3).toBe('shared');
		expect(requestToken).toHaveBeenCalledTimes(1);
	});

	it('does not pin a failed refresh — the next caller retries', async () => {
		const requestToken = vi
			.fn()
			.mockRejectedValueOnce(new Error('boom'))
			.mockResolvedValueOnce(baseToken({ token: 'recovered' }));
		const get = createTokenCache({
			providerLabel: 'P',
			readCredentials: () => ({ clientId: 'a', clientSecret: 'b' }),
			requestToken
		});

		await expect(get()).rejects.toThrow('boom');
		expect(await get()).toBe('recovered');
		expect(requestToken).toHaveBeenCalledTimes(2);
	});

	it('starts a new refresh when the shared one has hung past the limit', async () => {
		vi.useFakeTimers();
		try {
			const requestToken = vi
				.fn()
				// Never settles, as when the request that started it was cancelled.
				.mockImplementationOnce(() => new Promise(() => {}))
				.mockResolvedValueOnce(baseToken({ token: 'second' }));
			const get = createTokenCache({
				providerLabel: 'P',
				readCredentials: () => ({ clientId: 'a', clientSecret: 'b' }),
				requestToken
			});

			void get();
			vi.advanceTimersByTime(STALE_REFRESH_MS + 1);
			expect(await get()).toBe('second');
			expect(requestToken).toHaveBeenCalledTimes(2);
		} finally {
			vi.useRealTimers();
		}
	});

	it('keeps sharing a refresh that is still within the limit', async () => {
		vi.useFakeTimers();
		try {
			let resolveToken!: (value: ReturnType<typeof baseToken>) => void;
			const requestToken = vi.fn().mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						resolveToken = resolve;
					})
			);
			const get = createTokenCache({
				providerLabel: 'P',
				readCredentials: () => ({ clientId: 'a', clientSecret: 'b' }),
				requestToken
			});

			const first = get();
			vi.advanceTimersByTime(STALE_REFRESH_MS - 1);
			const second = get();
			resolveToken(baseToken({ token: 'shared' }));
			expect(await first).toBe('shared');
			expect(await second).toBe('shared');
			expect(requestToken).toHaveBeenCalledTimes(1);
		} finally {
			vi.useRealTimers();
		}
	});

	it('does not let a stale refresh that settles late clear the newer one', async () => {
		vi.useFakeTimers();
		try {
			let resolveStale!: (value: ReturnType<typeof baseToken>) => void;
			let resolveNewer!: (value: ReturnType<typeof baseToken>) => void;
			const requestToken = vi
				.fn()
				.mockImplementationOnce(() => new Promise((resolve) => (resolveStale = resolve)))
				.mockImplementationOnce(() => new Promise((resolve) => (resolveNewer = resolve)));
			const get = createTokenCache({
				providerLabel: 'P',
				readCredentials: () => ({ clientId: 'a', clientSecret: 'b' }),
				requestToken
			});

			const stale = get();
			vi.advanceTimersByTime(STALE_REFRESH_MS + 1);
			const newer = get();
			// The stale attempt settles first, with an already expired token.
			resolveStale(baseToken({ token: 'old', expiresIn: 1, obtainedAt: 0 }));
			await stale;
			// A caller now must join the newer refresh, not start a third.
			const joined = get();
			resolveNewer(baseToken({ token: 'new' }));
			expect(await newer).toBe('new');
			expect(await joined).toBe('new');
			expect(requestToken).toHaveBeenCalledTimes(2);
		} finally {
			vi.useRealTimers();
		}
	});

	it('fetches a new token after invalidate()', async () => {
		const requestToken = vi
			.fn()
			.mockResolvedValueOnce(baseToken({ token: 'revoked' }))
			.mockResolvedValueOnce(baseToken({ token: 'replacement' }));
		const get = createTokenCache({
			providerLabel: 'P',
			readCredentials: () => ({ clientId: 'a', clientSecret: 'b' }),
			requestToken
		});

		expect(await get()).toBe('revoked');
		get.invalidate();
		expect(await get()).toBe('replacement');
		expect(requestToken).toHaveBeenCalledTimes(2);
	});
});
