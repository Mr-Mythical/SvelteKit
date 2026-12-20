import { env } from '$lib/server/privateEnv';

/**
 * Keys for what a route keeps in Cloudflare's cache (`platform.caches.default`)
 * when the route must run before anyone gets the kept copy, as with the share
 * images of a page that can be hidden.
 *
 * That cache goes by address. Up to version 7 the Cloudflare adapter looked
 * every incoming GET up in it before any route ran, so a copy kept under an
 * address anyone could type was handed out without the route's checks. Version
 * 8 does not, but the protection stays in case something in front of the site
 * does: the key carries a signature made with the server's secret, so it is a
 * real address on this site that no visitor can work out.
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
