/**
 * Reading from Cloudflare's cache (`platform.caches.default`), where routes
 * keep what is costly to make.
 */

/**
 * The response kept under a key, as a copy whose headers can still be
 * changed. What the cache hands out has read-only headers, and a response
 * still gets headers after its route returned it: the security headers
 * (hooks.server.ts), and any cookie SvelteKit has to set. Undefined without
 * a cache, without a kept response, and when the cache fails.
 */
export async function keptResponse(
	cache: Cache | undefined,
	key: Request | string
): Promise<Response | undefined> {
	const kept = await cache?.match(key).catch(() => undefined);
	return kept && new Response(kept.body, kept);
}
