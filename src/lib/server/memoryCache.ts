/**
 * Tiny TTL cache for per-isolate (per-worker) in-memory deduplication of
 * expensive upstream calls. Not a persistent or cross-isolate cache — its
 * purpose is to absorb bursts (e.g. a user mounting a component on every
 * navigation) without re-querying a points-rate-limited upstream like
 * Warcraft Logs.
 *
 * Settled values are shared by every request of the isolate. In-flight
 * promises are shared only within one request: on Workers a fetch or a
 * database socket belongs to the request that opened it, and is cancelled
 * when that request's visitor goes away. A second request awaiting it would
 * then wait for an answer that never comes, until the runtime ends it with
 * an error. So within a request N concurrent callers make 1 upstream call;
 * across requests the first to finish fills the cache for the rest.
 */
import { getRequestEvent } from '$app/server';

interface CacheEntry<T> {
	value: T;
	expires: number;
}

interface PendingEntry<T> {
	promise: Promise<T>;
	expires: number;
}

type PendingMap = Map<string, PendingEntry<unknown>>;

const store = new Map<string, CacheEntry<unknown>>();
/** In-flight loads outside a request (tests, scripts). */
const sharedPending: PendingMap = new Map();
/** In-flight loads of each request in progress, found by the request's `locals`. */
const requestPending = new WeakMap<object, PendingMap>();

/** The in-flight loads this caller may join: its own request's only. */
function pendingMap(): PendingMap {
	let request: object | null = null;
	try {
		request = getRequestEvent().locals;
	} catch {
		// Outside a request.
	}
	if (!request) return sharedPending;
	let map = requestPending.get(request);
	if (!map) {
		map = new Map();
		requestPending.set(request, map);
	}
	return map;
}
/**
 * Above this many entries, a write first drops the expired ones. Keys per
 * user (e.g. `character-reports:<userId>`) would otherwise stay for the life
 * of the worker, since an entry only goes when its key is read again.
 */
const SWEEP_ABOVE = 500;

function now(): number {
	return Date.now();
}

export function memoryCacheGet<T>(key: string): T | undefined {
	const entry = store.get(key);
	if (!entry) return undefined;
	if (entry.expires <= now()) {
		store.delete(key);
		return undefined;
	}
	return entry.value as T;
}

export function memoryCacheSet<T>(key: string, value: T, ttlMs: number): void {
	if (store.size >= SWEEP_ABOVE) {
		const t = now();
		for (const [k, entry] of store) if (entry.expires <= t) store.delete(k);
	}
	store.set(key, { value, expires: now() + ttlMs });
}

/** How many values are kept; for tests. */
export function memoryCacheSize(): number {
	return store.size;
}

export function memoryCacheDelete(key: string): void {
	store.delete(key);
}

/**
 * Run `load` once for concurrent callers of the same request: a caller that
 * comes while one is running shares its promise. Nothing is kept once it
 * settles; for that use memoryCacheGetOrSet.
 */
export function shareInFlight<T>(key: string, load: () => Promise<T>): Promise<T> {
	const pending = pendingMap();
	const running = pending.get(key) as PendingEntry<T> | undefined;
	if (running) return running.promise;
	const entry = { expires: Infinity } as PendingEntry<T>;
	pending.set(key, entry);
	entry.promise = (async () => {
		try {
			return await load();
		} finally {
			if (pending.get(key) === entry) pending.delete(key);
		}
	})();
	return entry.promise;
}

/**
 * Return a cached value or compute it via `fetcher`. Concurrent callers with
 * the same key in the same request share a single in-flight promise (see the
 * top of this file for why not across requests). On error, the failure is
 * not cached.
 */
export async function memoryCacheGetOrSet<T>(
	key: string,
	ttlMs: number,
	fetcher: () => Promise<T>
): Promise<T> {
	const cached = memoryCacheGet<T>(key);
	if (cached !== undefined) return cached;

	const pending = pendingMap();
	const inflight = pending.get(key) as PendingEntry<T> | undefined;
	if (inflight && inflight.expires > now()) {
		return inflight.promise;
	}

	// Registered before the fetch starts, so a fetcher that fails at once
	// still finds its own entry to remove.
	const entry = { expires: now() + 30_000 } as PendingEntry<T>;
	pending.set(key, entry);
	entry.promise = (async () => {
		try {
			const value = await fetcher();
			memoryCacheSet(key, value, ttlMs);
			return value;
		} finally {
			// A fetch that outlived its 30 s may have been replaced by a newer
			// one; that one stays for its own callers to share.
			if (pending.get(key) === entry) pending.delete(key);
		}
	})();
	return entry.promise;
}
