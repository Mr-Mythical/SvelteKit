import { and, eq } from 'drizzle-orm';
import { env } from '$lib/server/privateEnv';
import { getUserDb } from '../../db/userDb';
import { accounts } from '../../db/userSchema';
import { dbOperation } from '../../db/_helpers';
import { logServerError } from '$lib/server/logger';

// Safety margin so we refresh slightly before Battle.net actually rejects the
// token. Bnet tokens are typically valid for 24h.
const EXPIRY_BUFFER_SECONDS = 60;

export interface BattleNetAccountRow {
	userId: string;
	accessToken: string | null;
	refreshToken: string | null;
	expiresAt: number | null; // unix seconds
	scope: string | null;
}

export async function getBattleNetAccount(userId: string): Promise<BattleNetAccountRow | null> {
	return dbOperation('getBattleNetAccount', async () => {
		const db = getUserDb();
		const rows = await db
			.select({
				userId: accounts.userId,
				accessToken: accounts.access_token,
				refreshToken: accounts.refresh_token,
				expiresAt: accounts.expires_at,
				scope: accounts.scope
			})
			.from(accounts)
			.where(and(eq(accounts.userId, userId), eq(accounts.provider, 'battlenet')))
			.limit(1);

		return rows[0] ?? null;
	});
}

/**
 * Refresh an expired Battle.net OAuth token using the stored refresh_token and
 * persist the new values on the `accounts` row. Returns the fresh access token
 * with the scope it carries, or null when the refresh failed (user must
 * reauthenticate). Never throws.
 */
async function refreshBattleNetToken(
	userId: string,
	refreshToken: string,
	storedScope: string | null
): Promise<{ token: string; scope: string | null } | null> {
	const clientId = env.AUTH_BATTLENET_ID;
	const clientSecret = env.AUTH_BATTLENET_SECRET;
	if (!clientId || !clientSecret) return null;

	const basic = btoa(`${clientId}:${clientSecret}`);
	const body = new URLSearchParams({
		grant_type: 'refresh_token',
		refresh_token: refreshToken
	});

	let payload: {
		access_token?: string;
		refresh_token?: string;
		expires_in?: number;
		scope?: string;
		token_type?: string;
	};
	try {
		const response = await fetch('https://oauth.battle.net/token', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded',
				Authorization: `Basic ${basic}`
			},
			body
		});
		if (!response.ok) {
			logServerError(
				'db/bnetAccount',
				`refresh rejected status=${response.status}`,
				new Error(`status ${response.status}`)
			);
			return null;
		}
		// Inside the try: a proxy's HTML error page with a 200 must not throw.
		payload = await response.json();
	} catch (error) {
		logServerError('db/bnetAccount', 'refresh fetch failed', error);
		return null;
	}

	if (!payload.access_token || !payload.expires_in) return null;

	// OAuth lets a token response leave out the scope when it has not changed
	// (RFC 6749 section 5.1), so a missing scope keeps the stored one.
	const scope = payload.scope ?? storedScope;
	const nextExpiresAt = Math.floor(Date.now() / 1000) + payload.expires_in;
	try {
		const db = getUserDb();
		await db
			.update(accounts)
			.set({
				access_token: payload.access_token,
				refresh_token: payload.refresh_token ?? refreshToken,
				expires_at: nextExpiresAt,
				...(payload.scope ? { scope: payload.scope } : {}),
				token_type: payload.token_type ?? 'bearer'
			})
			.where(and(eq(accounts.userId, userId), eq(accounts.provider, 'battlenet')));
	} catch (error) {
		// Persistence is best-effort: callers can still use the fresh access
		// token even if writing the new expiry/refresh fails. We log so a
		// recurring write failure (and the resulting stale `expires_at`) is
		// observable rather than silent.
		logServerError('db/bnetAccount', 'token-row update failed', error);
	}

	return { token: payload.access_token, scope };
}

/**
 * The state of the signed-in user's Battle.net sign-in:
 * - `valid`: a usable access token, refreshed if it had expired, with its scope.
 * - `none`: no Battle.net account (or no token) is linked.
 * - `expired`: an account is linked but its token expired and could not be
 *   refreshed (Battle.net normally issues no refresh token), so the player
 *   has to sign in again. `scope` is the scope the old token had.
 */
export type BattleNetTokenState =
	| { status: 'valid'; token: string; scope: string | null }
	| { status: 'none' }
	| { status: 'expired'; scope: string | null };

/**
 * Return a valid Battle.net user access token for the signed-in user, refreshing
 * transparently if the stored token has expired, or why there is none.
 *
 * @throws When the `accounts` row cannot be read (database errors are
 *         rethrown by `dbOperation`). Battle.net errors are never thrown.
 */
export async function getValidBattleNetUserToken(userId: string): Promise<BattleNetTokenState> {
	const account = await getBattleNetAccount(userId);
	if (!account?.accessToken) return { status: 'none' };

	const now = Math.floor(Date.now() / 1000);
	const stillValid = account.expiresAt !== null && account.expiresAt - EXPIRY_BUFFER_SECONDS > now;

	if (stillValid) {
		return { status: 'valid', token: account.accessToken, scope: account.scope };
	}

	if (!account.refreshToken) {
		// Token expired and nothing to refresh with - force reauth.
		return { status: 'expired', scope: account.scope };
	}

	const refreshed = await refreshBattleNetToken(userId, account.refreshToken, account.scope);
	if (!refreshed) return { status: 'expired', scope: account.scope };
	return { status: 'valid', ...refreshed };
}
