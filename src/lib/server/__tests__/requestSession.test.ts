import { describe, expect, it, vi } from 'vitest';
import { requestSession } from '../requestSession';

const SESSION = { user: { id: 'u1' }, expires: '2027-01-01T00:00:00.000Z' };

describe('requestSession', () => {
	it('looks the session up once per request', async () => {
		const auth = vi.fn(async () => SESSION);
		const locals = { auth } as unknown as App.Locals;
		const [first, second] = await Promise.all([requestSession(locals), requestSession(locals)]);
		expect(first).toBe(SESSION);
		expect(second).toBe(SESSION);
		expect(auth).toHaveBeenCalledTimes(1);
	});

	it('looks it up again for another request', async () => {
		const auth = vi.fn(async () => SESSION);
		await requestSession({ auth } as unknown as App.Locals);
		await requestSession({ auth } as unknown as App.Locals);
		expect(auth).toHaveBeenCalledTimes(2);
	});

	it('falls back to getSession, and answers null without either', async () => {
		const getSession = vi.fn(async () => SESSION);
		expect(await requestSession({ getSession } as unknown as App.Locals)).toBe(SESSION);
		expect(await requestSession({} as unknown as App.Locals)).toBeNull();
	});
});
