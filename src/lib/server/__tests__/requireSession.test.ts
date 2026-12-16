import { describe, expect, it } from 'vitest';
import { requireSession } from '../requireSession';

describe('requireSession', () => {
	it('answers 401 when there is no session lookup at all', async () => {
		const result = await requireSession({});
		expect('response' in result && result.response.status).toBe(401);
	});

	it('answers 401 for a visitor who is not signed in', async () => {
		const result = await requireSession({ getSession: async () => null });
		if (!('response' in result)) throw new Error('expected a response');
		expect(result.response.status).toBe(401);
		expect(await result.response.json()).toEqual({ error: 'Not authenticated' });
	});

	it('answers 401 for a session without a user id', async () => {
		const result = await requireSession({ getSession: async () => ({ user: {} }) });
		expect('response' in result && result.response.status).toBe(401);
	});

	it('answers 503 when the session lookup itself failed', async () => {
		const result = await requireSession({
			getSession: async () => null,
			sessionLookupFailed: true
		});
		if (!('response' in result)) throw new Error('expected a response');
		expect(result.response.status).toBe(503);
		expect(await result.response.json()).toEqual({
			error: 'Could not check your sign-in. Try again shortly.'
		});
	});

	it('returns only the user id for a signed-in user', async () => {
		const result = await requireSession({
			getSession: async () =>
				({ user: { id: 'user-1', name: 'Testplayer#1234' } }) as { user: { id: string } }
		});
		expect(result).toEqual({ session: { user: { id: 'user-1' } } });
	});

	it('ignores a stale failure flag when a session was found', async () => {
		const result = await requireSession({
			getSession: async () => ({ user: { id: 'user-1' } }),
			sessionLookupFailed: true
		});
		expect(result).toEqual({ session: { user: { id: 'user-1' } } });
	});
});
