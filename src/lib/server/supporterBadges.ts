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
import { refreshSupporterStatus } from './supporter';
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

async function recheck(userIds: string[]): Promise<void> {
	for (const userId of userIds) {
		try {
			const link = await getPatreonLink(userId);
			if (link) await refreshSupporterStatus(link);
		} catch (error) {
			logServerWarn('supporterBadges', `re-check failed for ${userId}`, error);
		}
	}
}

async function readBadges(now: number, waitUntil?: WaitUntil): Promise<Set<string>> {
	const rows = await listSupporterCharacters(new Date(now - BADGE_MAX_AGE_MS));
	const stale = new Set<string>();
	for (const row of rows) {
		if (now - row.checkedAt.getTime() > RECHECK_AFTER_MS) stale.add(row.userId);
	}
	if (stale.size > 0 && waitUntil) waitUntil(recheck([...stale].slice(0, RECHECKS_PER_READ)));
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
