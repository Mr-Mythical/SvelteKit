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

export async function verifyDiscordSignature(
	publicKeyHex: string,
	signatureHex: string | null,
	timestamp: string | null,
	body: string
): Promise<boolean> {
	if (!signatureHex || !timestamp) return false;
	const key = hexToBytes(publicKeyHex);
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
