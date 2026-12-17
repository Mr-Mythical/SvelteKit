import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
	isTokenExpired,
	requestClientCredentialsToken,
	TOKEN_EXPIRY_MARGIN_MS
} from '../oauthBase';
import type { AccessToken } from '$lib/types/apiTypes';

describe('isTokenExpired', () => {
	it('returns true for tokens whose lifetime is exhausted', () => {
		const token: AccessToken = {
			token: 't',
			expiresIn: 60,
			obtainedAt: Date.now() - 120_000
		};
		expect(isTokenExpired(token)).toBe(true);
	});

	it('returns false for fresh tokens', () => {
		const token: AccessToken = {
			token: 't',
			expiresIn: 3600,
			obtainedAt: Date.now()
		};
		expect(isTokenExpired(token)).toBe(false);
	});

	it('treats the exact expiry instant as expired', () => {
		const now = Date.now();
		vi.useFakeTimers();
		vi.setSystemTime(now);
		try {
			const token: AccessToken = { token: 't', expiresIn: 10, obtainedAt: now - 10_000 };
			expect(isTokenExpired(token)).toBe(true);
		} finally {
			vi.useRealTimers();
		}
	});

	it('counts a token as expired a minute before its real expiry', () => {
		const now = Date.now();
		vi.useFakeTimers();
		vi.setSystemTime(now);
		try {
			const lifetime = 3600;
			const obtainedAt = now - lifetime * 1000 + TOKEN_EXPIRY_MARGIN_MS;
			expect(isTokenExpired({ token: 't', expiresIn: lifetime, obtainedAt })).toBe(true);
			expect(isTokenExpired({ token: 't', expiresIn: lifetime, obtainedAt: obtainedAt + 1 })).toBe(
				false
			);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('requestClientCredentialsToken', () => {
	const url = 'https://example.com/oauth/token';

	beforeEach(() => {
		(global.fetch as ReturnType<typeof vi.fn>).mockReset();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('POSTs basic-auth client credentials and returns a normalized token', async () => {
		(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
			ok: true,
			json: async () => ({ access_token: 'abc123', expires_in: 3600 })
		});

		const result = await requestClientCredentialsToken(url, 'cid', 'csecret', 'TestProvider');

		expect(global.fetch).toHaveBeenCalledTimes(1);
		const [calledUrl, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
		expect(calledUrl).toBe(url);
		expect(init.method).toBe('POST');
		expect(init.headers['Authorization']).toBe(`Basic ${btoa('cid:csecret')}`);
		expect(init.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
		expect(init.body).toContain('grant_type=client_credentials');

		expect(result.token).toBe('abc123');
		expect(result.expiresIn).toBe(3600);
		expect(typeof result.obtainedAt).toBe('number');
	});

	it('throws an error including the provider label and HTTP status on failure', async () => {
		(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
			ok: false,
			status: 503,
			json: async () => ({})
		});

		await expect(requestClientCredentialsToken(url, 'cid', 'csecret', 'Blizzard')).rejects.toThrow(
			/Blizzard.*503/
		);
	});

	it.each([
		['no access_token', { expires_in: 3600 }],
		['an empty access_token', { access_token: '', expires_in: 3600 }],
		['no expires_in', { access_token: 'abc' }],
		['a string expires_in', { access_token: 'abc', expires_in: '3600' }],
		['a zero expires_in', { access_token: 'abc', expires_in: 0 }]
	])('rejects a 200 answer with %s', async (_label, body) => {
		(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
			ok: true,
			json: async () => body
		});
		await expect(requestClientCredentialsToken(url, 'cid', 'csecret', 'WCL')).rejects.toThrow(
			'Invalid WCL token response.'
		);
	});

	it('gives the request a timeout so a hung token endpoint fails', async () => {
		(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
			ok: true,
			json: async () => ({ access_token: 'abc', expires_in: 3600 })
		});
		await requestClientCredentialsToken(url, 'cid', 'csecret', 'TestProvider');
		const [, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
		expect(init.signal).toBeInstanceOf(AbortSignal);
	});

	it('counts the lifetime from when the token was requested', async () => {
		const start = Date.now();
		vi.useFakeTimers();
		vi.setSystemTime(start);
		try {
			(global.fetch as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => {
				vi.setSystemTime(start + 2_000);
				return { ok: true, json: async () => ({ access_token: 'abc', expires_in: 3600 }) };
			});
			const result = await requestClientCredentialsToken(url, 'cid', 'csecret', 'TestProvider');
			expect(result.obtainedAt).toBe(start);
		} finally {
			vi.useRealTimers();
		}
	});
});
