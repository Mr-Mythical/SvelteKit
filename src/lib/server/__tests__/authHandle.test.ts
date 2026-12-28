import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Adapter } from '@auth/core/adapters';
import type { RequestEvent } from '@sveltejs/kit';
import { parseSetCookie } from 'cookie';
import { createAuthHandle, type SiteAuthConfig } from '../authHandle';

vi.mock('$lib/server/privateEnv', () => ({ env: {} }));

// The real Auth.js answers here; only its database is made up.
const user = { id: 'user-1', name: 'Testname', email: 'x@example.test', emailVerified: null };
let expires: Date;

function config(): SiteAuthConfig {
	return {
		adapter: {
			getSessionAndUser: async (sessionToken: string) =>
				sessionToken === 'token-1'
					? { session: { sessionToken, userId: user.id, expires }, user }
					: null,
			// Auth.js checks that the rest exist; nothing here calls them.
			createUser: async () => null,
			getUser: async () => null,
			getUserByEmail: async () => null,
			getUserByAccount: async () => null,
			updateUser: async () => null,
			linkAccount: async () => null,
			createSession: async () => null,
			updateSession: async () => null,
			deleteSession: async () => null
		} as unknown as Adapter,
		providers: [
			{
				id: 'battlenet',
				name: 'Battle.net',
				type: 'oauth',
				// PKCE needs the real Web Crypto types, which jsdom replaces.
				checks: ['none'],
				clientId: 'client',
				clientSecret: 'secret',
				authorization: 'https://oauth.battle.net/authorize',
				token: 'https://oauth.battle.net/token',
				userinfo: 'https://oauth.battle.net/userinfo'
			}
		],
		secret: 'a-secret-for-tests-only',
		trustHost: true,
		session: { strategy: 'database' },
		logger: { error: () => {} }
	};
}

function eventFor(path: string, init?: RequestInit) {
	const set = vi.fn();
	const url = new URL(path, 'http://localhost');
	return {
		set,
		event: {
			url,
			request: new Request(url, init),
			locals: {} as App.Locals,
			cookies: { set, parse: parseSetCookie }
		} as unknown as RequestEvent
	};
}

const handle = createAuthHandle(config);

beforeEach(() => {
	expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
});

describe('the Auth.js handle', () => {
	it('passes a page on and gives it one function under both names', async () => {
		const { event } = eventFor('/week');
		const resolve = vi.fn(async () => new Response('page'));
		expect(await (await handle({ event, resolve })).text()).toBe('page');
		expect(event.locals.getSession).toBe(event.locals.auth);
		expect(await event.locals.auth?.()).toBeNull();
	});

	it('reads the session from its cookie and passes the renewed cookie on', async () => {
		const { event, set } = eventFor('/', { headers: { cookie: 'authjs.session-token=token-1' } });
		await handle({ event, resolve: async () => new Response('page') });

		expect(await event.locals.auth?.()).toMatchObject({ user: { name: 'Testname' } });
		expect(set).toHaveBeenCalledWith(
			'authjs.session-token',
			'token-1',
			expect.objectContaining({ path: '/', httpOnly: true, sameSite: 'lax' })
		);
	});

	it('answers /auth/session itself', async () => {
		const { event } = eventFor('/auth/session');
		const resolve = vi.fn(async () => new Response('page'));
		const response = await handle({ event, resolve });
		expect(resolve).not.toHaveBeenCalled();
		expect(await response.json()).toBeNull();
	});

	it('starts a sign-in with the callback address under /auth', async () => {
		const { event } = eventFor('/auth/signin/battlenet', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded',
				'X-Auth-Return-Redirect': '1'
			},
			body: new URLSearchParams({ callbackUrl: 'http://localhost/week' }).toString()
		});
		const response = await handle({ event, resolve: vi.fn() });
		const target = new URL(((await response.json()) as { url: string }).url);
		expect(target.origin).toBe('https://oauth.battle.net');
		expect(target.searchParams.get('redirect_uri')).toBe(
			'http://localhost/auth/callback/battlenet'
		);
	});

	it('leaves addresses that only look like its own to the site', async () => {
		for (const path of ['/auth', '/auth/unknown', '/author/session']) {
			const { event } = eventFor(path);
			const resolve = vi.fn(async () => new Response('page'));
			await handle({ event, resolve });
			expect(resolve, path).toHaveBeenCalledTimes(1);
		}
	});
});
