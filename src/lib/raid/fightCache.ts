/**
 * A small in-memory cache for whole-fight payloads on the raid log page.
 *
 * A pull's damage and healing series, casts, deaths and healers easily run
 * to hundreds of KB. These used to go to localStorage, where expired entries
 * were only removed when the same key was read again, so a few pulls filled
 * the origin's quota and every other localStorage write on the site (theme,
 * recents, chart caches) then failed silently. Memory is enough here: the
 * cache only needs to make "back to fights, pick the same pull again" and
 * back/forward between pulls instant during one visit.
 */

/** The prefix the old localStorage cache wrote whole fights under. */
export const LEGACY_FIGHT_CACHE_PREFIX = 'raid-log:';

export interface FightCache<T> {
	get(key: string): T | null;
	set(key: string, value: T): void;
	clear(): void;
	readonly size: number;
}

/**
 * At most `max` entries, each kept for `ttlMs`. A Map keeps insertion order,
 * so re-inserting on read makes the oldest entry the least recently used.
 */
export function createFightCache<T>(options: {
	max: number;
	ttlMs: number;
	now?: () => number;
}): FightCache<T> {
	const { max, ttlMs, now = Date.now } = options;
	const entries = new Map<string, { at: number; value: T }>();

	return {
		get(key) {
			const entry = entries.get(key);
			if (!entry) return null;
			if (now() - entry.at > ttlMs) {
				entries.delete(key);
				return null;
			}
			entries.delete(key);
			entries.set(key, entry);
			return entry.value;
		},
		set(key, value) {
			entries.delete(key);
			entries.set(key, { at: now(), value });
			while (entries.size > max) {
				const oldest = entries.keys().next().value;
				if (oldest === undefined) break;
				entries.delete(oldest);
			}
		},
		clear() {
			entries.clear();
		},
		get size() {
			return entries.size;
		}
	};
}

/**
 * Remove every whole-fight entry the old localStorage cache left behind, so
 * visitors whose quota is already full get the space back. Returns how many
 * keys were removed. Never throws: storage may be blocked.
 */
export function sweepLegacyFightCache(storage: Storage | null | undefined): number {
	if (!storage) return 0;
	try {
		const stale: string[] = [];
		for (let index = 0; index < storage.length; index += 1) {
			const key = storage.key(index);
			if (key?.startsWith(LEGACY_FIGHT_CACHE_PREFIX)) stale.push(key);
		}
		for (const key of stale) storage.removeItem(key);
		return stale.length;
	} catch {
		return 0;
	}
}
