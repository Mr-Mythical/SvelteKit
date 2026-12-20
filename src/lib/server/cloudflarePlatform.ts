import { waitUntil } from 'cloudflare:workers';
import type { RequestEvent } from '@sveltejs/kit';

/**
 * Gives a request the `event.platform` the site reads: Cloudflare's cache, a
 * way to keep work running after the response, and the visitor's country. The
 * Cloudflare adapter filled it in until version 8. Every reader treats each
 * part as optional, so without this nothing would fail: nothing would be
 * cached, and background work would be cut off.
 *
 * There is no cache outside Cloudflare's runtime (`vite dev`, tests).
 */
export function providePlatform(event: RequestEvent): void {
	const platform = {
		ctx: { waitUntil: (promise: Promise<unknown>) => waitUntil(promise) },
		caches: (globalThis as { caches?: unknown }).caches,
		cf: (event.request as { cf?: unknown }).cf
	} as App.Platform;
	// The property is read-only for the app's other code, not for the adapter's part.
	(event as { platform?: App.Platform }).platform = platform;
}
