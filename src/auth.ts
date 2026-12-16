import type { SvelteKitAuthConfig } from '@auth/sveltekit';
import { SvelteKitAuth } from '@auth/sveltekit';
import BattleNet from '@auth/core/providers/battlenet';
import { DrizzleAdapter } from '@auth/drizzle-adapter';
import type { Account, Session } from '@auth/core/types';
import type { AdapterUser } from '@auth/core/adapters';
import { getUserDb } from '$lib/db/userDb.js';
import { users, accounts, sessions, verificationTokens } from '$lib/db/userSchema.js';
import { touchUserProfile } from '$lib/server/profileTouch';
import { refreshRosterFromBattleNet } from '$lib/data/myWowRoster';
import { logServerError } from '$lib/server/logger';
import { publicSession } from '$lib/auth/publicSession';
import { dev } from '$app/environment';
import { getRequestEvent } from '$app/server';
import { env } from '$env/dynamic/private';
import { and, eq } from 'drizzle-orm';
import { recordUsageEvents } from '$lib/db/analytics';

/**
 * Keep work running after the response has gone. On Cloudflare a promise that
 * is not handed to waitUntil can be cancelled as soon as the response is
 * sent, so the redirect that ends a sign-in would cut it off.
 */
function runAfterResponse(promise: Promise<unknown>): void {
	try {
		const platform = getRequestEvent().platform;
		(platform?.ctx ?? platform?.context)?.waitUntil(promise);
	} catch {
		// No request in scope (tests, scripts): the promise just runs on its own.
	}
}

/** Count an auth event without ever blocking or failing the sign-in flow. */
function countAuthEvent(event: 'sign_in' | 'sign_up') {
	runAfterResponse(
		recordUsageEvents([{ event, path: '/auth', label: '' }]).catch((error) =>
			logServerError('auth/usage', `failed to count ${event}`, error)
		)
	);
}

/**
 * Store the tokens and scope from this sign-in on the user's Battle.net
 * account row. DrizzleAdapter's `linkAccount` only runs on the very first
 * sign-in, so later sign-ins (for example after the requested scopes changed)
 * would otherwise keep the old token and scope.
 */
async function storeBattleNetTokens(userId: string, account: Account): Promise<void> {
	try {
		const db = getUserDb();
		await db
			.update(accounts)
			.set({
				access_token: account.access_token ?? null,
				refresh_token: account.refresh_token ?? null,
				expires_at: account.expires_at ?? null,
				token_type: account.token_type ?? 'bearer',
				scope: account.scope ?? null,
				id_token: typeof account.id_token === 'string' ? account.id_token : null,
				session_state: typeof account.session_state === 'string' ? account.session_state : null
			})
			.where(and(eq(accounts.userId, userId), eq(accounts.provider, 'battlenet')));
	} catch (error) {
		// Best effort: the stored token may now be stale. It is refreshed only
		// when a refresh token is stored; otherwise the user must sign in again
		// before their roster can be read. Never block the sign-in for this.
		logServerError('auth/signIn', 'failed to update battlenet account tokens', error);
	}
}

/**
 * Auth.js's logger. A session lookup that fails (the database is down, say)
 * is logged as a SessionTokenError and then answered as "no session". The flag
 * lets requireSession tell that apart from a visitor who is not signed in.
 */
export function logAuthError(error: Error): void {
	const type = (error as { type?: string }).type ?? error.name;
	if (type === 'SessionTokenError') {
		try {
			getRequestEvent().locals.sessionLookupFailed = true;
		} catch {
			// No request in scope: nothing to flag.
		}
	}
	// Log a summary, never the raw error: a failed Drizzle query carries its
	// parameters (session tokens, Battle.net access and refresh tokens) in its
	// message, stack and `.params`, and those must not reach the logs.
	logServerError('auth', `${type}: ${error.message}`, describeAuthErrorCause(error));
}

/** Auth.js errors are marked with a string `type` and wrap their cause as `cause.err`. */
function isAuthError(value: Error): boolean {
	return typeof (value as { type?: unknown }).type === 'string';
}

/** Drop the `params: ...` part Drizzle appends to a failed query's message. */
function withoutQueryParams(message: string): string {
	return message.replace(/\nparams:[\s\S]*$/, '');
}

function describeError(value: Error): string {
	const code = (value as { code?: unknown }).code;
	const codePart = typeof code === 'string' || typeof code === 'number' ? ` (${code})` : '';
	return `${value.name}${codePart}: ${withoutQueryParams(value.message)}`;
}

/**
 * Says what went wrong under an Auth.js error without any query parameters.
 * Skips the Auth.js wrappers to the first other error (usually Drizzle's
 * DrizzleQueryError), then follows its `cause` down to the database driver's
 * error, whose code and message say why (connection refused, timeout, ...).
 * Only names, codes and messages are kept, with Drizzle's params removed.
 * Exported for tests.
 */
export function describeAuthErrorCause(error: Error): string {
	let current: unknown = error;
	for (let depth = 0; depth < 5 && current instanceof Error && isAuthError(current); depth++) {
		current = (current.cause as { err?: unknown } | undefined)?.err;
	}
	if (current === undefined || current === null) return 'no underlying error';
	if (!(current instanceof Error)) return 'underlying error is not an Error';

	const parts = [describeError(current)];
	let inner: unknown = current.cause;
	for (let depth = 0; depth < 5 && inner instanceof Error; depth++) {
		parts.push(describeError(inner));
		inner = inner.cause;
	}
	return parts.join(' <- ');
}

function createAdapter() {
	const db = getUserDb();

	const adapter = DrizzleAdapter(db, {
		usersTable: users,
		accountsTable: accounts,
		sessionsTable: sessions,
		verificationTokensTable: verificationTokens
	});

	return adapter;
}

/** The Auth.js config, built per request. Exported for tests. */
export function authConfig(): SvelteKitAuthConfig {
	const authRequest: SvelteKitAuthConfig = {
		adapter: createAdapter(),
		providers: [
			BattleNet({
				clientId: env.AUTH_BATTLENET_ID,
				clientSecret: env.AUTH_BATTLENET_SECRET,
				issuer:
					(env.AUTH_BATTLENET_ISSUER as
						| 'https://eu.battle.net/oauth'
						| 'https://us.battle.net/oauth'
						| 'https://kr.battle.net/oauth'
						| 'https://tw.battle.net/oauth'
						| undefined) ?? 'https://eu.battle.net/oauth',
				checks: ['pkce', 'nonce', 'state'],
				authorization: {
					params: {
						// `wow.profile` is required to read the signed-in user's WoW
						// character roster via `/profile/user/wow`. Existing users
						// need to sign in again after this change to re-consent.
						scope: 'openid wow.profile'
					}
				}
			})
		],
		secret: env.AUTH_SECRET,
		// The host comes from the request (Cloudflare sets it). For local OAuth
		// set AUTH_URL=http://localhost:5173.
		trustHost: true,
		// Debug logging writes session tokens and OAuth tokens to the logs, so it
		// stays off outside `vite dev`. `dev` is fixed at build time, unlike
		// process.env.NODE_ENV, which Cloudflare does not set at runtime.
		debug: dev,
		logger: { error: logAuthError },
		session: {
			strategy: 'database' as const,
			maxAge: 30 * 24 * 60 * 60, // 30 days in seconds
			updateAge: 24 * 60 * 60 // 24 hours - how often to update the session
		},
		// The session cookie keeps Auth.js's default name and options: httpOnly,
		// SameSite=Lax, and on HTTPS the Secure flag and the `__Secure-` prefix,
		// which stops an insecure origin from setting or overwriting it.
		events: {
			createUser() {
				countAuthEvent('sign_up');
			},
			async signIn({ user, account }) {
				// Runs after Auth.js has created the user and linked the account, so
				// `user.id` is our user id even on a first sign-in (the signIn
				// callback still sees the Battle.net profile id then).
				if (account?.provider !== 'battlenet' || !user?.id) return;
				countAuthEvent('sign_in');
				await storeBattleNetTokens(user.id, account);

				// Sync the roster after the redirect has gone, so the sign-in does
				// not wait on Blizzard. If it is cut short, the account panel and
				// dashboard ask for a refresh while the stored roster is empty.
				const userId = user.id;
				runAfterResponse(
					refreshRosterFromBattleNet(userId).catch((error) =>
						logServerError('auth/signIn', 'background roster sync failed', error)
					)
				);
			}
		},
		callbacks: {
			async session({ session, user }: { session: Session; user: AdapterUser }) {
				if (user?.id && session) {
					// At most one write per user per hour from each isolate; never throws.
					await touchUserProfile(user.id, user.name || session.user?.name || 'Unknown');
				}
				// Never hand back what Auth.js passed in: it holds the session token
				// and the user's e-mail address, and the root layout sends the
				// session to the browser.
				return publicSession(session, user) as Session;
			}
		}
	};

	return authRequest;
}

export const { handle, signIn, signOut } = SvelteKitAuth(async () => authConfig());
