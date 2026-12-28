import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { signIn, signOut } from '../client';

const answer = vi.fn();

beforeEach(() => {
	answer.mockReset();
	vi.stubGlobal('fetch', answer);
	window.history.replaceState(null, '', '/week?region=eu');
});
afterEach(() => vi.unstubAllGlobals());

/** A hash is the only address jsdom can go to; the reload after it does nothing here. */
const replyWith = (url: string) => answer.mockResolvedValue(new Response(JSON.stringify({ url })));

it('posts the sign-in to Auth.js with the current page to return to, then goes where it says', async () => {
	replyWith('http://localhost:3000/week?region=eu#signed-in');
	await signIn('battlenet');
	const [path, init] = answer.mock.calls[0];
	expect(path).toBe('/auth/signin/battlenet');
	expect(init.method).toBe('POST');
	expect(init.headers).toMatchObject({ 'X-Auth-Return-Redirect': '1' });
	expect((init.body as URLSearchParams).get('callbackUrl')).toBe(
		`${window.location.origin}/week?region=eu`
	);
	expect(window.location.hash).toBe('#signed-in');
});

it('returns to another page when asked', async () => {
	replyWith('#done');
	await signOut({ redirectTo: '/' });
	expect(answer.mock.calls[0][0]).toBe('/auth/signout');
	expect((answer.mock.calls[0][1].body as URLSearchParams).get('callbackUrl')).toBe('/');
});
