/**
 * Supporter status for a signed-in user, with a background re-check against
 * Patreon so a lapsed pledge stops counting without anyone visiting /support.
 */
import { getPatreonLink, updatePatreonLink, type PatreonLink } from '$lib/db/patreonLinks';
import { logServerWarn } from './logger';
import { fetchPatreonIdentity, getPatreonConfig, refreshPatreonTokens } from './patreon';

const RECHECK_AFTER_MS = 24 * 60 * 60 * 1000;
const TOKEN_REFRESH_MARGIN_MS = 24 * 60 * 60 * 1000;

/** Re-read the pledge from Patreon and store the result. */
export async function refreshSupporterStatus(link: PatreonLink): Promise<boolean> {
	const config = getPatreonConfig();
	if (!config) return link.isSupporter;

	let accessToken = link.accessToken;
	const expiring =
		link.tokenExpiresAt && link.tokenExpiresAt.getTime() - Date.now() < TOKEN_REFRESH_MARGIN_MS;
	if (expiring && link.refreshToken) {
		const tokens = await refreshPatreonTokens(config, link.refreshToken);
		if (tokens) {
			accessToken = tokens.accessToken;
			await updatePatreonLink(link.userId, {
				accessToken: tokens.accessToken,
				refreshToken: tokens.refreshToken ?? link.refreshToken,
				tokenExpiresAt: tokens.expiresAt
			});
		}
	}

	const result = await fetchPatreonIdentity(config, accessToken);
	if (result.kind === 'ok') {
		await updatePatreonLink(link.userId, {
			patronStatus: result.identity.patronStatus,
			isSupporter: result.identity.isSupporter
		});
		return result.identity.isSupporter;
	}
	if (result.kind === 'unauthorized') {
		// Access was revoked on Patreon's side; stop counting until they reconnect.
		await updatePatreonLink(link.userId, { isSupporter: false });
		return false;
	}
	// Patreon unavailable: keep the last known answer rather than drop a supporter.
	return link.isSupporter;
}

/**
 * Stored supporter status. A stale status is re-checked in the background via
 * `waitUntil`, so page loads never wait on Patreon.
 */
export async function getSupporterStatus(
	userId: string,
	waitUntil?: (promise: Promise<unknown>) => void
): Promise<boolean> {
	const link = await getPatreonLink(userId);
	if (!link) return false;

	if (Date.now() - link.checkedAt.getTime() > RECHECK_AFTER_MS) {
		const recheck = refreshSupporterStatus(link).catch((error) =>
			logServerWarn('supporter', `status re-check failed for ${userId}`, error)
		);
		waitUntil?.(recheck);
	}
	return link.isSupporter;
}
