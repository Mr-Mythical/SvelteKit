/**
 * Signing in and out from the browser: the parts of @auth/sveltekit's client
 * this site uses (see $lib/server/authHandle for why it is not used itself).
 */

interface RedirectOptions {
	/** Where to go afterwards; the current page when left out. */
	redirectTo?: string;
}

/** Posts to Auth.js, then goes to the address it answers with. */
async function postAndLeave(path: string, redirectTo: string): Promise<void> {
	const response = await fetch(path, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/x-www-form-urlencoded',
			// Auth.js answers with the address as JSON instead of a redirect.
			'X-Auth-Return-Redirect': '1'
		},
		body: new URLSearchParams({ callbackUrl: redirectTo })
	});
	const data = (await response.json()) as { url?: string };
	const url = data.url ?? redirectTo;
	window.location.href = url;
	// With a hash in the address the browser may stay on the page as it is.
	if (url.includes('#')) window.location.reload();
}

/** Starts a sign-in: Battle.net for every button on this site. */
export function signIn(provider: 'battlenet', options: RedirectOptions = {}): Promise<void> {
	return postAndLeave(`/auth/signin/${provider}`, options.redirectTo ?? window.location.href);
}

export function signOut(options: RedirectOptions = {}): Promise<void> {
	return postAndLeave('/auth/signout', options.redirectTo ?? window.location.href);
}
