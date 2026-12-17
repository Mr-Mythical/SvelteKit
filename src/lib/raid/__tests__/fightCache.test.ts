import { describe, it, expect, beforeEach } from 'vitest';
import { createFightCache, LEGACY_FIGHT_CACHE_PREFIX, sweepLegacyFightCache } from '../fightCache';

describe('createFightCache', () => {
	it('returns what was stored', () => {
		const cache = createFightCache<{ id: number }>({ max: 3, ttlMs: 1000 });
		cache.set('a', { id: 1 });
		expect(cache.get('a')).toEqual({ id: 1 });
		expect(cache.get('missing')).toBeNull();
	});

	it('forgets an entry once it is older than the TTL', () => {
		let clock = 0;
		const cache = createFightCache<string>({ max: 3, ttlMs: 1000, now: () => clock });
		cache.set('a', 'first');
		clock = 999;
		expect(cache.get('a')).toBe('first');
		clock = 2001;
		expect(cache.get('a')).toBeNull();
		expect(cache.size).toBe(0);
	});

	it('keeps at most max entries and drops the least recently used', () => {
		const cache = createFightCache<number>({ max: 2, ttlMs: 60_000 });
		cache.set('a', 1);
		cache.set('b', 2);
		// Reading "a" makes "b" the oldest.
		cache.get('a');
		cache.set('c', 3);
		expect(cache.size).toBe(2);
		expect(cache.get('b')).toBeNull();
		expect(cache.get('a')).toBe(1);
		expect(cache.get('c')).toBe(3);
	});

	it('clear() empties the cache', () => {
		const cache = createFightCache<number>({ max: 2, ttlMs: 60_000 });
		cache.set('a', 1);
		cache.clear();
		expect(cache.size).toBe(0);
	});
});

describe('sweepLegacyFightCache', () => {
	beforeEach(() => localStorage.clear());

	it('removes only the old whole-fight keys', () => {
		localStorage.setItem(`${LEGACY_FIGHT_CACHE_PREFIX}AbCdEfGh12345678:3`, '{}');
		localStorage.setItem(`${LEGACY_FIGHT_CACHE_PREFIX}AbCdEfGh12345678:7`, '{}');
		localStorage.setItem('damage-average:3001:5', '{}');
		localStorage.setItem('mode-watcher-mode', 'dark');

		expect(sweepLegacyFightCache(localStorage)).toBe(2);
		expect(localStorage.length).toBe(2);
		expect(localStorage.getItem('damage-average:3001:5')).toBe('{}');
		expect(localStorage.getItem('mode-watcher-mode')).toBe('dark');
	});

	it('does nothing without storage', () => {
		expect(sweepLegacyFightCache(null)).toBe(0);
	});

	it('never throws when storage is blocked', () => {
		const blocked = {
			get length(): number {
				throw new Error('blocked');
			}
		} as unknown as Storage;
		expect(sweepLegacyFightCache(blocked)).toBe(0);
	});
});
