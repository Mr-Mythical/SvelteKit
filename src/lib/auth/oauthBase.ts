import type { AccessToken } from '$lib/types/apiTypes';

/**
 * How long a token request may take. The pending request is shared by every
 * request on the isolate (see tokenCacheBase.ts), so a token endpoint that
 * hangs must turn into an error instead of holding them all.
 */
export const TOKEN_REQUEST_TIMEOUT_MS = 8_000;

/**
 * A token counts as expired this long before the provider says it does, so
 * one handed out just before expiry does not run out mid-request.
 */
export const TOKEN_EXPIRY_MARGIN_MS = 60_000;

/**
 * Generic OAuth2 client-credentials token request.
 * Used by both Warcraft Logs and Battle.net OAuth wrappers.
 */
export async function requestClientCredentialsToken(
	tokenUrl: string,
	clientId: string,
	clientSecret: string,
	providerLabel: string
): Promise<AccessToken> {
	const params = new URLSearchParams();
	params.append('grant_type', 'client_credentials');

	const encodedCredentials = btoa(`${clientId}:${clientSecret}`);

	// Taken before the request: the provider's lifetime starts when it issues
	// the token, so counting from the reply would run late by the latency.
	const requestedAt = Date.now();
	const response = await fetch(tokenUrl, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/x-www-form-urlencoded',
			Authorization: `Basic ${encodedCredentials}`
		},
		body: params.toString(),
		signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS)
	});

	if (!response.ok) {
		throw new Error(`Failed to acquire ${providerLabel} Bearer Token (status ${response.status}).`);
	}

	const data = (await response.json()) as { access_token?: unknown; expires_in?: unknown };

	// Without these checks a missing expires_in makes the expiry NaN, which
	// never counts as expired, and a missing access_token is sent as
	// "Bearer undefined" for the life of the isolate.
	if (
		typeof data?.access_token !== 'string' ||
		!data.access_token ||
		typeof data.expires_in !== 'number' ||
		!Number.isFinite(data.expires_in) ||
		data.expires_in <= 0
	) {
		throw new Error(`Invalid ${providerLabel} token response.`);
	}

	return {
		token: data.access_token,
		expiresIn: data.expires_in,
		obtainedAt: requestedAt
	};
}

export function isTokenExpired(accessToken: AccessToken): boolean {
	const expiryTime = accessToken.obtainedAt + accessToken.expiresIn * 1000;
	return Date.now() >= expiryTime - TOKEN_EXPIRY_MARGIN_MS;
}
