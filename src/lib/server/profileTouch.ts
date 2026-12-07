import { createOrUpdateUserProfile } from '$lib/db/users';
import { logServerError } from '$lib/server/logger';

/**
 * The session callback runs on every signed-in request. Writing the profile row each time
 * costs a database round trip per page view, so each isolate writes it at most once an hour
 * per user. The row only feeds "last seen" and the stored battletag, which can lag that long.
 */
export const PROFILE_TOUCH_MS = 60 * 60 * 1000;

/** Past this many users the map is cleared, so a long-lived isolate never grows without bound. */
const MAX_TRACKED = 5_000;

const lastTouched = new Map<string, number>();

/** Create or refresh the user's profile row, unless this isolate already did so within the hour. */
export async function touchUserProfile(
	userId: string,
	battletag: string,
	now: number = Date.now()
): Promise<void> {
	const last = lastTouched.get(userId);
	if (last !== undefined && now - last < PROFILE_TOUCH_MS) return;

	if (lastTouched.size >= MAX_TRACKED) lastTouched.clear();
	// Claim the slot before the write, so requests that arrive together write once.
	lastTouched.set(userId, now);
	try {
		await createOrUpdateUserProfile(userId, { battletag });
	} catch (error) {
		// Let the next request try again.
		if (lastTouched.get(userId) === now) lastTouched.delete(userId);
		logServerError('auth/session', 'failed to upsert user profile', error);
	}
}

/** Tests only: forget every recorded write. */
export function resetProfileTouches(): void {
	lastTouched.clear();
}
