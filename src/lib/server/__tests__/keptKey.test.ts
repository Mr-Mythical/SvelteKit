import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ AUTH_SECRET: 'test-secret' as string | undefined }));
vi.mock('$lib/server/privateEnv', () => ({ env }));

import { keptKey } from '../keptKey';

const URL_A = new URL('https://example.com/character/eu/silvermoon/testchar/card.png?v=1');

beforeEach(() => {
	env.AUTH_SECRET = 'test-secret';
});

describe('keptKey', () => {
	it('is the same path with a signed query, the same each time', async () => {
		const key = await keptKey(URL_A, 'card', '1');
		expect(key).toMatch(
			/^https:\/\/example\.com\/character\/eu\/silvermoon\/testchar\/card\.png\?kept=[0-9a-f]{32}$/
		);
		expect(await keptKey(URL_A, 'card', '1')).toBe(key);
	});

	it('changes with the label, the path, the version and the secret', async () => {
		const key = await keptKey(URL_A, 'card', '1');
		const other = new URL('https://example.com/character/eu/silvermoon/otherchar/card.png?v=1');
		const keys = [
			await keptKey(URL_A, 'gradient', '1'),
			await keptKey(other, 'card', '1'),
			await keptKey(URL_A, 'card', '2')
		];
		env.AUTH_SECRET = 'another-secret';
		keys.push(await keptKey(URL_A, 'card', '1'));
		for (const k of keys) expect(k).not.toBe(key);
		expect(new Set(keys).size).toBe(keys.length);
	});

	it('gives no key without a secret, so nothing is kept under a guessable address', async () => {
		env.AUTH_SECRET = undefined;
		expect(await keptKey(URL_A, 'card', '1')).toBeNull();
		env.AUTH_SECRET = '';
		expect(await keptKey(URL_A, 'card', '1')).toBeNull();
	});
});
