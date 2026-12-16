import { describe, expect, it } from 'vitest';
import { publicSession } from '../publicSession';

// What Auth.js hands the session callback with the database strategy: the
// sessions row merged with the whole users row.
const rawSession = () => ({
	sessionToken: 'secret-session-token',
	userId: 'user-1',
	expires: '2027-01-15T00:00:00.000Z',
	user: {
		id: 'user-1',
		name: 'Testplayer#1234',
		email: 'testplayer@example.com',
		emailVerified: null,
		image: null
	}
});

describe('publicSession', () => {
	it('keeps only the id, name, avatar and expiry', () => {
		const raw = rawSession();
		expect(publicSession(raw, raw.user)).toEqual({
			expires: '2027-01-15T00:00:00.000Z',
			user: { id: 'user-1', name: 'Testplayer#1234', image: null }
		});
	});

	it('never passes on the session token, user id column or e-mail address', () => {
		const raw = rawSession();
		const json = JSON.stringify(publicSession(raw, raw.user));
		expect(json).not.toContain('secret-session-token');
		expect(json).not.toContain('sessionToken');
		expect(json).not.toContain('userId');
		expect(json).not.toContain('email');
		expect(json).not.toContain('testplayer@example.com');
	});

	it('reads the user from the session when none is given', () => {
		const result = publicSession(rawSession());
		expect(result?.user).toEqual({ id: 'user-1', name: 'Testplayer#1234', image: null });
	});

	it('returns null without a session or a user id', () => {
		expect(publicSession(null)).toBeNull();
		expect(publicSession({ expires: '2027-01-15T00:00:00.000Z', user: { name: 'x' } })).toBeNull();
	});
});
