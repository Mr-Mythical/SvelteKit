import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Account, Session, User } from '@auth/core/types';
import type { AdapterUser } from '@auth/core/adapters';

const mocks = vi.hoisted(() => ({
	update: vi.fn(),
	set: vi.fn(),
	where: vi.fn(),
	refreshRoster: vi.fn(),
	recordUsage: vi.fn(),
	touchProfile: vi.fn(),
	waitUntil: vi.fn(),
	event: null as null | { locals: App.Locals; platform?: unknown }
}));

const environment = vi.hoisted(() => ({ dev: false }));
vi.mock('$app/environment', () => ({
	browser: false,
	building: false,
	version: 'test',
	get dev() {
		return environment.dev;
	}
}));
vi.mock('$lib/db/userDb.js', () => ({
	getUserDb: () => ({ update: mocks.update })
}));
vi.mock('@auth/drizzle-adapter', () => ({ DrizzleAdapter: () => ({}) }));
vi.mock('$lib/data/myWowRoster', () => ({ refreshRosterFromBattleNet: mocks.refreshRoster }));
vi.mock('$lib/db/analytics', () => ({ recordUsageEvents: mocks.recordUsage }));
vi.mock('$lib/server/profileTouch', () => ({ touchUserProfile: mocks.touchProfile }));
vi.mock('$app/server', () => ({
	getRequestEvent: () => {
		if (!mocks.event) throw new Error('no request in scope');
		return mocks.event;
	}
}));

import { authConfig, describeAuthErrorCause, logAuthError } from '../auth';
import { AdapterError, SessionTokenError } from '@auth/core/errors';
import { DrizzleQueryError } from 'drizzle-orm';

const battleNetAccount = (): Account => ({
	provider: 'battlenet',
	type: 'oidc',
	providerAccountId: '12345',
	access_token: 'new-access-token',
	expires_at: 1_900_000_000,
	token_type: 'bearer',
	scope: 'openid wow.profile'
});

beforeEach(() => {
	mocks.where.mockResolvedValue(undefined);
	mocks.set.mockReturnValue({ where: mocks.where });
	mocks.update.mockReturnValue({ set: mocks.set });
	mocks.refreshRoster.mockResolvedValue(null);
	mocks.recordUsage.mockResolvedValue(undefined);
	mocks.touchProfile.mockResolvedValue(undefined);
	mocks.event = { locals: {} as App.Locals, platform: { ctx: { waitUntil: mocks.waitUntil } } };
});

afterEach(() => {
	vi.clearAllMocks();
	vi.restoreAllMocks();
	mocks.event = null;
	environment.dev = false;
});

describe('auth config', () => {
	it('keeps debug logging, which logs tokens, off outside the dev server', () => {
		expect(authConfig().debug).toBe(false);
		environment.dev = true;
		expect(authConfig().debug).toBe(true);
	});

	it('keeps the default session cookie, so HTTPS gets the __Secure- prefix and Secure flag', () => {
		expect(authConfig().cookies?.sessionToken).toBeUndefined();
	});
});

describe('session callback', () => {
	it('sends out no session token, user id column or e-mail address', async () => {
		const user = {
			id: 'user-1',
			name: 'Testplayer#1234',
			email: 'testplayer@example.com',
			emailVerified: null,
			image: null
		} as AdapterUser;
		const raw = {
			sessionToken: 'secret-session-token',
			userId: 'user-1',
			expires: '2027-01-15T00:00:00.000Z',
			user
		} as unknown as Session;

		const session = authConfig().callbacks!.session!;
		const result = await (session as (args: unknown) => Promise<Session>)({
			session: raw,
			user
		});

		expect(result).toEqual({
			expires: '2027-01-15T00:00:00.000Z',
			user: { id: 'user-1', name: 'Testplayer#1234', image: null }
		});
		expect(JSON.stringify(result)).not.toMatch(/secret-session-token|userId|email/);
		expect(mocks.touchProfile).toHaveBeenCalledWith('user-1', 'Testplayer#1234');
	});
});

describe('signIn event', () => {
	const signIn = () =>
		authConfig().events!.signIn! as (message: {
			user: User;
			account?: Account | null;
			isNewUser?: boolean;
		}) => Promise<void>;

	it('stores the new tokens on the account of our user id', async () => {
		await signIn()({ user: { id: 'user-1' }, account: battleNetAccount() });
		expect(mocks.set).toHaveBeenCalledWith(
			expect.objectContaining({ access_token: 'new-access-token', scope: 'openid wow.profile' })
		);
		expect(mocks.where).toHaveBeenCalledTimes(1);
	});

	it('hands the roster sync and the sign-in count to waitUntil', async () => {
		await signIn()({ user: { id: 'user-1' }, account: battleNetAccount(), isNewUser: true });
		expect(mocks.refreshRoster).toHaveBeenCalledWith('user-1');
		expect(mocks.recordUsage).toHaveBeenCalledWith([
			{ event: 'sign_in', path: '/auth', label: '' }
		]);
		expect(mocks.waitUntil).toHaveBeenCalledTimes(2);
	});

	it('does not fail the sign-in when the token update or the sync fails', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		mocks.where.mockRejectedValueOnce(new Error('db down'));
		mocks.refreshRoster.mockRejectedValueOnce(new Error('blizzard down'));
		await expect(
			signIn()({ user: { id: 'user-1' }, account: battleNetAccount() })
		).resolves.toBeUndefined();
		await Promise.all(mocks.waitUntil.mock.calls.map(([promise]) => promise));
	});

	it('still runs without a request in scope', async () => {
		mocks.event = null;
		await signIn()({ user: { id: 'user-1' }, account: battleNetAccount() });
		expect(mocks.refreshRoster).toHaveBeenCalledWith('user-1');
		expect(mocks.waitUntil).not.toHaveBeenCalled();
	});

	it('ignores other providers', async () => {
		await signIn()({ user: { id: 'user-1' }, account: { ...battleNetAccount(), provider: 'x' } });
		expect(mocks.update).not.toHaveBeenCalled();
		expect(mocks.refreshRoster).not.toHaveBeenCalled();
	});
});

describe('logAuthError', () => {
	it('flags a failed session lookup on the request', () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		logAuthError(new SessionTokenError('connection refused'));
		expect(mocks.event?.locals.sessionLookupFailed).toBe(true);
	});

	it('leaves other auth errors unflagged', () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		logAuthError(new Error('something else'));
		expect(mocks.event?.locals.sessionLookupFailed).toBeUndefined();
	});
	// Built the way Auth.js builds them: the adapter wrapper throws an
	// AdapterError around Drizzle's error, and the session lookup then logs a
	// SessionTokenError around that. Auth.js marks its Error-wrapping
	// constructor internal, so the types only allow a message.
	const wrapAdapter = (error: Error) =>
		new (AdapterError as unknown as new (error: Error) => AdapterError)(error);
	const wrapSession = (error: Error) =>
		new (SessionTokenError as unknown as new (error: Error) => SessionTokenError)(error);

	function failedSessionLookup(): SessionTokenError {
		const driverError = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), {
			code: 'ECONNREFUSED'
		});
		const queryError = new DrizzleQueryError(
			'select "session_token" from "session" where "session_token" = $1',
			['secret-session-token', 'secret-refresh-token'],
			driverError
		);
		return wrapSession(wrapAdapter(queryError));
	}

	it('never logs query parameters such as session or account tokens', () => {
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
		logAuthError(failedSessionLookup());
		logAuthError(wrapAdapter(failedSessionLookup()));

		expect(consoleError).toHaveBeenCalledTimes(2);
		for (const call of consoleError.mock.calls) {
			for (const argument of call) {
				// Only strings are logged, so no error object can carry params,
				// a stack or a `.params` property into the logs.
				expect(typeof argument).toBe('string');
				expect(argument).not.toContain('secret-session-token');
				expect(argument).not.toContain('secret-refresh-token');
			}
		}
	});

	it('keeps the driver error code and message, which say what went wrong', () => {
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
		logAuthError(failedSessionLookup());
		const logged = consoleError.mock.calls[0].join(' ');
		expect(logged).toContain('SessionTokenError');
		expect(logged).toContain('Failed query: select');
		expect(logged).toContain('Error (ECONNREFUSED): connect ECONNREFUSED 127.0.0.1:5432');
	});
});

describe('describeAuthErrorCause', () => {
	it('describes a plain error with its params removed', () => {
		const error = new DrizzleQueryError('insert into "account" values ($1)', [
			'secret-access-token'
		]);
		expect(describeAuthErrorCause(error)).toBe(
			'Error: Failed query: insert into "account" values ($1)'
		);
	});

	it('says when an Auth.js error wraps nothing', () => {
		expect(describeAuthErrorCause(new SessionTokenError('lookup failed'))).toBe(
			'no underlying error'
		);
	});

	it('does not stringify a thrown value that is not an Error', () => {
		const error = new AdapterError('wrapped', { cause: { err: 'secret-session-token' } });
		expect(describeAuthErrorCause(error)).toBe('underlying error is not an Error');
	});
});
