/**
 * Supporter status for a signed-in user, with a background re-check against
 * Patreon so a lapsed pledge stops counting without anyone visiting /support.
 */
import { getPatreonLink, updatePatreonLink, type PatreonLink } from '$lib/db/patreonLinks';
import { logServerWarn } from './logger';
import { fetchPatreonIdentity, getPatreonConfig, refreshPatreonTokens } from './patreon';

const RECHECK_AFTER_MS = 24 * 60 * 60 * 1000;
const TOKEN_REFRESH_MARGIN_MS = 24 * 60 * 60 * 1000;
/**
 * After a re-check fails (Patreon down, a timeout), background re-checks of
 * that user wait this long. The failure is kept per isolate, not stored:
 * checkedAt means "Patreon last confirmed the pledge", and moving it on a
 * failure would keep a lapsed pledge's badge alive through a long outage.
 */
export const FAILED_RECHECK_BACKOFF_MS = 60 * 60 * 1000;

/** When each user's last re-check failed, in this isolate. */
const failedAt = new Map<string, number>();
/** Users being re-checked in the background now, in this isolate. */
const inFlight = new Set<string>();

function noteFailure(userId: string): void {
	const now = Date.now();
	// Keep the map small: entries past the back-off no longer matter.
	if (failedAt.size >= 1000) {
		for (const [id, at] of failedAt) {
			if (now - at >= FAILED_RECHECK_BACKOFF_MS) failedAt.delete(id);
		}
	}
	failedAt.set(userId, now);
}

/**
 * What a re-check found:
 * - `ok`: Patreon answered, and `isSupporter` is its answer.
 * - `unauthorized`: Patreon no longer lets the site read the pledge (access
 *   revoked); the user has to connect Patreon again, retrying never helps.
 * - `unavailable`: Patreon could not be asked (not configured, down, an
 *   error); `isSupporter` is the last stored answer.
 */
export interface SupporterCheck {
	isSupporter: boolean;
	kind: 'ok' | 'unauthorized' | 'unavailable';
}

/**
 * Re-read the pledge from Patreon and store the result. Runs whenever it is
 * called (the /support page's "check now" uses it directly); a failure is
 * remembered so background re-checks back off. Throws when the request
 * itself fails (a timeout, a database error).
 */
export async function checkSupporterStatus(link: PatreonLink): Promise<SupporterCheck> {
	const config = getPatreonConfig();
	if (!config) return { isSupporter: link.isSupporter, kind: 'unavailable' };

	try {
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
			failedAt.delete(link.userId);
			return { isSupporter: result.identity.isSupporter, kind: 'ok' };
		}
		if (result.kind === 'unauthorized') {
			// Access was revoked on Patreon's side; stop counting until they reconnect.
			await updatePatreonLink(link.userId, { isSupporter: false });
			failedAt.delete(link.userId);
			return { isSupporter: false, kind: 'unauthorized' };
		}
		// Patreon unavailable: keep the last known answer rather than drop a supporter.
		noteFailure(link.userId);
		return { isSupporter: link.isSupporter, kind: 'unavailable' };
	} catch (error) {
		noteFailure(link.userId);
		throw error;
	}
}

/**
 * checkSupporterStatus without the reason: true when the user counts as a
 * supporter after the re-check.
 */
export async function refreshSupporterStatus(link: PatreonLink): Promise<boolean> {
	return (await checkSupporterStatus(link)).isSupporter;
}

/**
 * True while a background re-check of this user should not start: one is
 * already running in this isolate, or the last one failed less than
 * FAILED_RECHECK_BACKOFF_MS ago. The badge list uses it to pass over such
 * users before it picks whom to re-check, so they don't take every slot.
 */
export function recheckHeldBack(userId: string, now = Date.now()): boolean {
	if (inFlight.has(userId)) return true;
	const failed = failedAt.get(userId);
	return failed !== undefined && now - failed < FAILED_RECHECK_BACKOFF_MS;
}

/**
 * A background re-check of a user's pledge, or null when none should start:
 * one is already running in this isolate, or the last one failed less than
 * FAILED_RECHECK_BACKOFF_MS ago. Without this, every page view during a
 * Patreon outage would start another 1–3 Patreon requests, and parallel
 * loads would race to spend the same single-use refresh token.
 */
export function recheckInBackground(link: PatreonLink): Promise<void> | null {
	const { userId } = link;
	if (recheckHeldBack(userId)) return null;
	inFlight.add(userId);
	return checkSupporterStatus(link)
		.then(
			() => {},
			(error) => logServerWarn('supporter', `status re-check failed for ${userId}`, error)
		)
		.finally(() => inFlight.delete(userId));
}

/** Test hook. */
export function clearRecheckState(): void {
	failedAt.clear();
	inFlight.clear();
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
		const recheck = recheckInBackground(link);
		if (recheck) waitUntil?.(recheck);
	}
	return link.isSupporter;
}
