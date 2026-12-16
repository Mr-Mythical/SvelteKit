import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({
	DISCORD_PUBLIC_KEY: '',
	DISCORD_APPLICATION_ID: '123456789'
}));
const handlers = vi.hoisted(() => ({ handleCommand: vi.fn() }));
const discord = vi.hoisted(() => ({ editOriginalResponse: vi.fn() }));
const logger = vi.hoisted(() => ({ logServerError: vi.fn() }));

vi.mock('$env/dynamic/private', () => ({ env }));
vi.mock('$lib/server/discord/handlers', () => handlers);
vi.mock('$lib/server/discord/api', () => discord);
vi.mock('$lib/server/logger', () => logger);
vi.mock('$lib/db/analytics', () => ({ recordUsageEvents: vi.fn(async () => undefined) }));

import { POST } from '../+server';

type Event = Parameters<typeof POST>[0];

const hex = (bytes: ArrayBuffer) =>
	Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

let privateKey: CryptoKey;
let publicKey: string;

async function call(body: unknown) {
	const text = JSON.stringify(body);
	const timestamp = String(Math.floor(Date.now() / 1000));
	const signature = hex(
		await crypto.subtle.sign('Ed25519', privateKey, new TextEncoder().encode(timestamp + text))
	);
	const request = new Request('http://localhost/api/discord/interactions', {
		method: 'POST',
		headers: { 'x-signature-ed25519': signature, 'x-signature-timestamp': timestamp },
		body: text
	});
	const background: Promise<unknown>[] = [];
	const platform = { context: { waitUntil: (p: Promise<unknown>) => background.push(p) } };
	const response = await POST({ request, platform } as unknown as Event);
	await Promise.all(background);
	return response;
}

beforeEach(async () => {
	vi.clearAllMocks();
	const pair = (await crypto.subtle.generateKey('Ed25519', true, [
		'sign',
		'verify'
	])) as CryptoKeyPair;
	privateKey = pair.privateKey;
	publicKey = hex(await crypto.subtle.exportKey('raw', pair.publicKey));
	env.DISCORD_PUBLIC_KEY = publicKey;
});

describe('POST /api/discord/interactions', () => {
	it('answers a signed ping', async () => {
		const response = await call({ type: 1 });
		expect(await response.json()).toEqual({ type: 1 });
	});

	it('accepts a public key saved with a trailing newline', async () => {
		env.DISCORD_PUBLIC_KEY = `${publicKey}\n`;
		expect((await call({ type: 1 })).status).toBe(200);
	});

	it('reports an unusable public key instead of rejecting every request as badly signed', async () => {
		env.DISCORD_PUBLIC_KEY = 'not-a-key';
		const response = await call({ type: 1 });
		expect(response.status).toBe(503);
		expect(logger.logServerError).toHaveBeenCalledWith(
			'api/discord',
			'DISCORD_PUBLIC_KEY is unusable',
			expect.anything()
		);
	});

	it('logs a follow-up Discord refused', async () => {
		handlers.handleCommand.mockReturnValue({
			kind: 'deferred',
			ephemeral: true,
			run: async () => ({ content: 'done' })
		});
		discord.editOriginalResponse.mockResolvedValue({
			ok: false,
			status: 404,
			detail: '{"message": "Unknown Webhook"}'
		});
		const response = await call({ type: 2, token: 'tok', data: { name: 'goals' } });
		expect(await response.json()).toEqual({ type: 5, data: { flags: 64 } });
		expect(discord.editOriginalResponse).toHaveBeenCalledWith('123456789', 'tok', {
			content: 'done'
		});
		expect(logger.logServerError).toHaveBeenCalledWith(
			'api/discord',
			'follow-up refused (404) for goals',
			'{"message": "Unknown Webhook"}'
		);
	});

	it('logs nothing when the follow-up goes through', async () => {
		handlers.handleCommand.mockReturnValue({
			kind: 'deferred',
			ephemeral: false,
			run: async () => ({ content: 'done' })
		});
		discord.editOriginalResponse.mockResolvedValue({ ok: true, status: 200 });
		await call({ type: 2, token: 'tok', data: { name: 'week' } });
		expect(logger.logServerError).not.toHaveBeenCalled();
	});
});
