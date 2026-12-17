/**
 * Supporter badges on public pages. A character shows one while it is on the
 * Battle.net roster of an account whose Patreon pledge is active, unless the
 * supporter turned the badge off. The badge is a thank-you: it unlocks nothing.
 *
 * The badged characters are read once per worker every ten minutes. Pledges
 * are re-checked when their supporter visits; reading the list also re-checks
 * a few that have gone a day without, so a lapsed pledge loses its badge even
 * if that supporter never comes back.
 */
import { memberKey } from '$lib/calculations/teamPlan';
import { BADGE_PREFERENCE, getPatreonLink, listSupporterCharacters } from '$lib/db/patreonLinks';
import { memoryCacheDelete, memoryCacheGetOrSet } from './memoryCache';
import { recheckHeldBack, recheckInBackground } from './supporter';
import { logServerError, logServerWarn } from './logger';

const DAY_MS = 24 * 60 * 60 * 1000;
const CACHE_KEY = 'supporters:badges';
const CACHE_TTL_MS = 10 * 60 * 1000;
/** A pledge Patreon hasn't confirmed for this long shows no badge (pledges renew monthly). */
export const BADGE_MAX_AGE_MS = 35 * DAY_MS;
const RECHECK_AFTER_MS = DAY_MS;
/** Patreon calls one read of the list may start. */
const RECHECKS_PER_READ = 3;

type WaitUntil = (promise: Promise<unknown>) => void;

/**
 * Re-checks go through the same guard as a supporter's own page views: a
 * user whose last re-check failed within the hour, or who is being
 * re-checked now, is skipped, so a Patreon outage does not cost Patreon
 * calls on every read of the list.
 */
async function recheck(userIds: string[]): Promise<void> {
	for (const userId of userIds) {
		try {
			const link = await getPatreonLink(userId);
			if (link) await recheckInBackground(link);
		} catch (error) {
			logServerWarn('supporterBadges', `re-check failed for ${userId}`, error);
		}
	}
}

async function readBadges(now: number, waitUntil?: WaitUntil): Promise<Set<string>> {
	const rows = await listSupporterCharacters(new Date(now - BADGE_MAX_AGE_MS));
	// The oldest confirmation per stale user: one row per character, one link per user.
	const stale = new Map<string, number>();
	for (const row of rows) {
		const checkedAt = row.checkedAt.getTime();
		if (now - checkedAt <= RECHECK_AFTER_MS) continue;
		// A user whose re-check failed within the hour (or is running) would
		// only be skipped later, so leave them out here and let the slot go to
		// someone else. Otherwise a few failing users, always the oldest, would
		// take every slot during a long outage.
		if (recheckHeldBack(row.userId)) continue;
		const known = stale.get(row.userId);
		if (known === undefined || checkedAt < known) stale.set(row.userId, checkedAt);
	}
	if (stale.size > 0 && waitUntil) {
		// Oldest first, so the pledges closest to losing their badge are asked about first.
		const oldest = [...stale]
			.sort((a, b) => a[1] - b[1])
			.slice(0, RECHECKS_PER_READ)
			.map(([userId]) => userId);
		waitUntil(recheck(oldest));
	}
	return new Set(rows.map((row) => memberKey(row)));
}

/** The characters among `keys` (`region:realm:name`) that show a supporter badge. */
export async function supporterBadges(keys: string[], waitUntil?: WaitUntil): Promise<string[]> {
	if (keys.length === 0) return [];
	try {
		const badged = await memoryCacheGetOrSet(CACHE_KEY, CACHE_TTL_MS, () =>
			readBadges(Date.now(), waitUntil)
		);
		return keys.filter((key) => badged.has(key));
	} catch (error) {
		logServerError('supporterBadges', 'lookup failed', error);
		return [];
	}
}

export async function hasSupporterBadge(key: string, waitUntil?: WaitUntil): Promise<boolean> {
	return (await supporterBadges([key], waitUntil)).length > 0;
}

/** After a change to a supporter: this worker shows it at once, others within ten minutes. */
export function forgetSupporterBadges(): void {
	memoryCacheDelete(CACHE_KEY);
}

/** Whether a supporter shows the badge, from their profile preferences (on unless turned off). */
export function badgeShown(preferences: unknown): boolean {
	if (!preferences || typeof preferences !== 'object') return true;
	return (preferences as Record<string, unknown>)[BADGE_PREFERENCE] !== false;
}
