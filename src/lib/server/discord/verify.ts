/**
 * Discord signs every interaction request with the application's Ed25519 key.
 * Requests that fail this check must be rejected with 401.
 */

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
	if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(hex)) return null;
	const bytes = new Uint8Array(hex.length / 2);
	for (let i = 0; i < bytes.length; i++) {
		bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	}
	return bytes;
}

/**
 * Whether a configured public key can be used: 64 hex characters once
 * surrounding whitespace (a newline pasted with it) is dropped. A key that
 * fails this would reject every request, so the route reports it instead.
 */
export function isValidDiscordPublicKey(publicKeyHex: string): boolean {
	return hexToBytes(publicKeyHex.trim())?.length === 32;
}

/**
 * How far a request's timestamp may be from now. A signed request captured
 * and sent again later would otherwise run its command again.
 */
export const MAX_SIGNATURE_AGE_MS = 5 * 60 * 1000;

export async function verifyDiscordSignature(
	publicKeyHex: string,
	signatureHex: string | null,
	timestamp: string | null,
	body: string,
	now: number = Date.now()
): Promise<boolean> {
	if (!signatureHex || !timestamp || !/^\d{1,12}$/.test(timestamp)) return false;
	if (Math.abs(now - Number(timestamp) * 1000) > MAX_SIGNATURE_AGE_MS) return false;
	const key = hexToBytes(publicKeyHex.trim());
	const signature = hexToBytes(signatureHex);
	if (!key || key.length !== 32 || !signature || signature.length !== 64) return false;

	try {
		const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'Ed25519' }, false, [
			'verify'
		]);
		return await crypto.subtle.verify(
			'Ed25519',
			cryptoKey,
			signature,
			new TextEncoder().encode(timestamp + body)
		);
	} catch {
		return false;
	}
}
