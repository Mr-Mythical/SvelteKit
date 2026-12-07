/**
 * Patreon OAuth and supporter status.
 *
 * A supporter is an active patron of the campaign in `PATREON_CAMPAIGN_ID`.
 * The campaign id is always checked, so memberships of other creators that
 * Patreon may include in the identity response never count.
 */
import { env } from '$env/dynamic/private';
import { fetchWithTimeout } from './scoreSources';

const AUTHORIZE_URL = 'https://www.patreon.com/oauth2/authorize';
const TOKEN_URL = 'https://www.patreon.com/api/oauth2/token';
const IDENTITY_URL =
	'https://www.patreon.com/api/oauth2/v2/identity' +
	'?include=memberships.campaign&fields%5Bmember%5D=patron_status';
const SCOPES = 'identity identity.memberships';

export interface PatreonConfig {
	clientId: string;
	clientSecret: string;
	campaignId: string;
}

export function getPatreonConfig(): PatreonConfig | null {
	const { PATREON_CLIENT_ID, PATREON_CLIENT_SECRET, PATREON_CAMPAIGN_ID } = env;
	if (!PATREON_CLIENT_ID || !PATREON_CLIENT_SECRET || !PATREON_CAMPAIGN_ID) return null;
	return {
		clientId: PATREON_CLIENT_ID,
		clientSecret: PATREON_CLIENT_SECRET,
		campaignId: PATREON_CAMPAIGN_ID
	};
}

export function patreonRedirectUri(origin: string): string {
	return `${origin}/api/patreon/callback`;
}

export function patreonAuthorizeUrl(config: PatreonConfig, origin: string, state: string): string {
	const params = new URLSearchParams({
		response_type: 'code',
		client_id: config.clientId,
		redirect_uri: patreonRedirectUri(origin),
		scope: SCOPES,
		state
	});
	return `${AUTHORIZE_URL}?${params}`;
}

export interface PatreonTokens {
	accessToken: string;
	refreshToken: string | null;
	expiresAt: Date | null;
}

async function requestTokens(body: Record<string, string>): Promise<PatreonTokens | null> {
	const response = await fetchWithTimeout(TOKEN_URL, {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams(body).toString()
	});
	if (!response.ok) return null;
	const data = (await response.json()) as {
		access_token?: string;
		refresh_token?: string;
		expires_in?: number;
	};
	if (!data.access_token) return null;
	return {
		accessToken: data.access_token,
		refreshToken: data.refresh_token ?? null,
		expiresAt:
			typeof data.expires_in === 'number' ? new Date(Date.now() + data.expires_in * 1000) : null
	};
}

export function exchangePatreonCode(
	config: PatreonConfig,
	origin: string,
	code: string
): Promise<PatreonTokens | null> {
	return requestTokens({
		code,
		grant_type: 'authorization_code',
		client_id: config.clientId,
		client_secret: config.clientSecret,
		redirect_uri: patreonRedirectUri(origin)
	});
}

export function refreshPatreonTokens(
	config: PatreonConfig,
	refreshToken: string
): Promise<PatreonTokens | null> {
	return requestTokens({
		grant_type: 'refresh_token',
		refresh_token: refreshToken,
		client_id: config.clientId,
		client_secret: config.clientSecret
	});
}

export interface PatreonIdentity {
	patreonUserId: string;
	/** Status on our campaign, or null when the user has never been a member. */
	patronStatus: string | null;
	isSupporter: boolean;
}

interface IdentityResponse {
	data?: { id?: string };
	included?: {
		type?: string;
		attributes?: { patron_status?: string | null };
		relationships?: { campaign?: { data?: { id?: string } | null } };
	}[];
}

/** Pull our campaign's membership out of a JSON:API identity response. */
export function parsePatreonIdentity(
	payload: IdentityResponse,
	campaignId: string
): PatreonIdentity | null {
	const patreonUserId = payload.data?.id;
	if (!patreonUserId) return null;
	const membership = (payload.included ?? []).find(
		(item) => item.type === 'member' && item.relationships?.campaign?.data?.id === campaignId
	);
	const patronStatus = membership?.attributes?.patron_status ?? null;
	return { patreonUserId, patronStatus, isSupporter: patronStatus === 'active_patron' };
}

export type IdentityResult =
	| { kind: 'ok'; identity: PatreonIdentity }
	| { kind: 'unauthorized' }
	| { kind: 'error' };

export async function fetchPatreonIdentity(
	config: PatreonConfig,
	accessToken: string
): Promise<IdentityResult> {
	try {
		const response = await fetchWithTimeout(IDENTITY_URL, {
			headers: { Authorization: `Bearer ${accessToken}` }
		});
		if (response.status === 401 || response.status === 403) return { kind: 'unauthorized' };
		if (!response.ok) return { kind: 'error' };
		const identity = parsePatreonIdentity(
			(await response.json()) as IdentityResponse,
			config.campaignId
		);
		return identity ? { kind: 'ok', identity } : { kind: 'error' };
	} catch {
		return { kind: 'error' };
	}
}
