import { describe, expect, it } from 'vitest';
import { isValidDiscordPublicKey, MAX_SIGNATURE_AGE_MS, verifyDiscordSignature } from '../verify';

/** The moment the test requests were signed. */
const NOW = 1_700_000_000_000;

const hex = (bytes: ArrayBuffer) =>
	Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

async function signedRequest(body: string, timestamp: string) {
	const pair = (await crypto.subtle.generateKey('Ed25519', true, [
		'sign',
		'verify'
	])) as CryptoKeyPair;
	const publicKey = hex(await crypto.subtle.exportKey('raw', pair.publicKey));
	const signature = hex(
		await crypto.subtle.sign('Ed25519', pair.privateKey, new TextEncoder().encode(timestamp + body))
	);
	return { publicKey, signature };
}

describe('verifyDiscordSignature', () => {
	it('accepts a correctly signed request', async () => {
		const { publicKey, signature } = await signedRequest('{"type":1}', '1700000000');
		expect(
			await verifyDiscordSignature(publicKey, signature, '1700000000', '{"type":1}', NOW)
		).toBe(true);
	});

	it('rejects a tampered body or timestamp', async () => {
		const { publicKey, signature } = await signedRequest('{"type":1}', '1700000000');
		expect(
			await verifyDiscordSignature(publicKey, signature, '1700000000', '{"type":2}', NOW)
		).toBe(false);
		expect(
			await verifyDiscordSignature(publicKey, signature, '1700000001', '{"type":1}', NOW)
		).toBe(false);
	});

	it('rejects a correctly signed request sent again later', async () => {
		const { publicKey, signature } = await signedRequest('{"type":1}', '1700000000');
		const late = NOW + MAX_SIGNATURE_AGE_MS + 1000;
		expect(
			await verifyDiscordSignature(publicKey, signature, '1700000000', '{"type":1}', late)
		).toBe(false);
		expect(
			await verifyDiscordSignature(publicKey, signature, '1700000000', '{"type":1}', NOW + 60_000)
		).toBe(true);
	});

	it('rejects missing or malformed headers and keys', async () => {
		const ts = '1700000000';
		const { publicKey, signature } = await signedRequest('x', ts);
		// The well-formed request passes, so each rejection below is down to the one bad part.
		expect(await verifyDiscordSignature(publicKey, signature, ts, 'x', NOW)).toBe(true);
		expect(await verifyDiscordSignature(publicKey, null, ts, 'x', NOW)).toBe(false);
		expect(await verifyDiscordSignature(publicKey, signature, null, 'x', NOW)).toBe(false);
		expect(await verifyDiscordSignature(publicKey, 'zz', ts, 'x', NOW)).toBe(false);
		expect(await verifyDiscordSignature('abcd', signature, ts, 'x', NOW)).toBe(false);
		// Odd length, and valid hex one byte short.
		expect(await verifyDiscordSignature(publicKey, signature.slice(1), ts, 'x', NOW)).toBe(false);
		expect(await verifyDiscordSignature(publicKey, signature.slice(2), ts, 'x', NOW)).toBe(false);
		expect(await verifyDiscordSignature(publicKey.slice(2), signature, ts, 'x', NOW)).toBe(false);
	});

	it('accepts a public key pasted with surrounding whitespace', async () => {
		const { publicKey, signature } = await signedRequest('x', '1700000000');
		expect(await verifyDiscordSignature(` ${publicKey}\n`, signature, '1700000000', 'x', NOW)).toBe(
			true
		);
	});
});

describe('isValidDiscordPublicKey', () => {
	it('wants 64 hex characters, ignoring surrounding whitespace', async () => {
		const { publicKey } = await signedRequest('x', '1700000000');
		expect(isValidDiscordPublicKey(publicKey)).toBe(true);
		expect(isValidDiscordPublicKey(`${publicKey}\n`)).toBe(true);
		expect(isValidDiscordPublicKey(publicKey.slice(2))).toBe(false);
		expect(isValidDiscordPublicKey(`${publicKey.slice(2)}zz`)).toBe(false);
		expect(isValidDiscordPublicKey('')).toBe(false);
	});
});
