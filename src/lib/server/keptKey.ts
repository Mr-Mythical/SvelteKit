import { env } from '$env/dynamic/private';

/**
 * Keys for what a route keeps in Cloudflare's cache (`platform.caches.default`)
 * when the route must run before anyone gets the kept copy, as with the share
 * images of a page that can be hidden.
 *
 * The Cloudflare adapter's worker looks every incoming GET up in that same
 * cache, by its address, before any route runs. A kept copy under an address
 * anyone could type would be handed out without the route's checks. So the
 * key carries a signature made with the server's secret: it is a real address
 * on this site, but no visitor can work it out.
 */

const encoder = new TextEncoder();
let signer: { secret: string; key: Promise<CryptoKey> } | undefined;

/** The signing key, made once per secret: importing it costs more than signing. */
function signingKey(secret: string): Promise<CryptoKey> {
	if (signer?.secret !== secret) {
		const key = crypto.subtle.importKey(
			'raw',
			encoder.encode(secret),
			{ name: 'HMAC', hash: 'SHA-256' },
			false,
			['sign']
		);
		signer = { secret, key };
		// A failed import is not kept, so the next request tries again.
		key.catch(() => {
			if (signer?.key === key) signer = undefined;
		});
	}
	return signer.key;
}

/**
 * The key to keep the finished answer for `url` under: its own path with
 * `?kept=<signature>`. The signature covers `label`, the path and `version`,
 * so each version of each image gets its own key. Null when the server has
 * no secret (or signing fails): then nothing should be kept, since an
 * unsigned key could be requested directly.
 */
export async function keptKey(url: URL, label: string, version: string): Promise<string | null> {
	const secret = env.AUTH_SECRET;
	if (!secret) return null;
	try {
		const signature = await crypto.subtle.sign(
			'HMAC',
			await signingKey(secret),
			encoder.encode(`${label}\n${url.pathname}\n${version}`)
		);
		// 128 bits is far more than anyone could guess.
		const hex = Array.from(new Uint8Array(signature).subarray(0, 16), (byte) =>
			byte.toString(16).padStart(2, '0')
		).join('');
		return `${url.origin}${url.pathname}?kept=${hex}`;
	} catch {
		return null;
	}
}
