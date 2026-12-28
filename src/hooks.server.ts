import { sequence } from '@sveltejs/kit/hooks';
import { dev } from '$app/env';
import { handle as authHandle } from './auth';
import type { Handle } from '@sveltejs/kit/hooks';
import type { Session } from '@auth/core/types';
import { providePlatform } from '$lib/server/cloudflarePlatform';
import { fillScriptNonces } from '$lib/server/scriptNonce';

/** Battle.net OAuth authorize/token hosts (form POSTs + redirects). Wildcards alone are unreliable in form-action. */
const BATTLE_NET_FORM_ACTIONS = [
	'https://battle.net',
	'https://www.battle.net',
	'https://oauth.battle.net',
	'https://account.battle.net',
	'https://eu.battle.net',
	'https://us.battle.net',
	'https://kr.battle.net',
	'https://tw.battle.net',
	'https://*.battle.net'
].join(' ');

/**
 * The fallback policy, for responses SvelteKit does not render: Auth.js's own
 * answers, endpoints, redirects. Pages get the csp option's nonce policy from
 * kit.config.js instead, which stops injected scripts; this one keeps the
 * same directives without a nonce. script-src and frame-src allow any HTTPS
 * origin on purpose: AdSense loads its scripts and ad frames from many Google
 * hosts that change over time, and the raid and gearing pages load Wowhead's
 * tooltips. Listing hosts next to `https:` would add nothing. 'unsafe-eval'
 * is there because AdSense's own CSP guidance asks for it.
 */
const CSP_HEADER = [
	"default-src 'self'",
	"script-src 'self' 'unsafe-inline' 'unsafe-eval' https:",
	"worker-src 'self' blob:",
	"style-src 'self' 'unsafe-inline' https:",
	"img-src 'self' data: https:",
	"font-src 'self' data: https:",
	"connect-src 'self' https:",
	"frame-src 'self' https:",
	"frame-ancestors 'self'",
	"object-src 'none'",
	"base-uri 'self'",
	// Auth.js posts/redirects to Battle.net during OAuth; 'self' alone blocks sign-in.
	`form-action 'self' ${BATTLE_NET_FORM_ACTIONS}`
].join('; ');

/**
 * The headers every response from the server function leaves with. Static
 * files (static/, /_app) never reach the function: Cloudflare serves them
 * directly and takes their headers from the `_headers` file in the project root.
 */
function setSecurityHeaders(headers: Headers): void {
	// Never send HSTS from `vite dev`: browsers can pin https://localhost and
	// break OAuth. `dev` is fixed at build time; process.env.NODE_ENV is not set
	// on Cloudflare, so it cannot tell production apart.
	if (!dev) {
		headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
	}
	headers.set('X-Content-Type-Options', 'nosniff');
	headers.set('X-Frame-Options', 'SAMEORIGIN');
	headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
	// A rendered page already carries kit.csp's policy with this request's
	// nonce; replacing it would turn the protection off. Anything else (no
	// policy, or one a route passed on from fetch()) gets the fallback.
	if (!headers.get('Content-Security-Policy')?.includes("'nonce-")) {
		headers.set('Content-Security-Policy', CSP_HEADER);
	}
}

const handleSecurity: Handle = async ({ event, resolve }) => {
	// The head is in the first chunk of a page; later chunks (streamed data)
	// are left alone.
	let headDone = false;
	const response = await resolve(event, {
		transformPageChunk: ({ html }) => {
			if (headDone) return html;
			headDone = true;
			return fillScriptNonces(html);
		}
	});
	try {
		setSecurityHeaders(response.headers);
		return response;
	} catch {
		// Read-only headers: a response out of Cloudflare's cache, one a route
		// passed on from fetch(), or a redirect. The headers go on a copy of it.
		const copy = new Response(response.body, response);
		setSecurityHeaders(copy.headers);
		return copy;
	}
};

/**
 * Live binding wrapper. `sequence()` snapshots handlers at module init and
 * reads `handle.name`; during Vite HMR the Auth.js export can be briefly
 * undefined, which 500s every request (`Cannot read properties of undefined
 * (reading 'name')`).
 *
 * Auth.js already sets `event.locals.auth` / `getSession` — do not replace
 * that with a nested fetch to `/auth/session` (deadlocks the Vite SSR runner).
 */
async function handleAuth({ event, resolve }: Parameters<Handle>[0]) {
	if (typeof authHandle !== 'function') {
		return resolve(event);
	}
	return authHandle({
		event,
		resolve: (next, options) => {
			shareSessionLookup(next.locals);
			return resolve(next, options);
		}
	});
}

/**
 * Makes every `locals.auth()` and `locals.getSession()` call of one request
 * share a single lookup. Auth.js keeps sessions in the database, so each call
 * is a query (and a profile touch in the session callback), and the root
 * layout, a page's load and an endpoint can each ask in the same request.
 * Runs after Auth.js has set both functions and before any load or endpoint
 * calls them. A lookup that fails is shared too, so an outage costs one query
 * per request, not one per caller.
 */
export function shareSessionLookup(locals: App.Locals): void {
	const auth = locals.auth;
	const getSession = locals.getSession;
	if (auth) locals.auth = once(auth);
	if (getSession) {
		// Auth.js makes getSession the same function as auth; keep them one lookup.
		locals.getSession = getSession === auth ? locals.auth : once(getSession);
	}
}

function once(lookup: () => Promise<Session | null>): () => Promise<Session | null> {
	let pending: Promise<Session | null> | undefined;
	return () => (pending ??= lookup());
}

const handlePlatform: Handle = ({ event, resolve }) => {
	providePlatform(event);
	return resolve(event);
};

// The platform first, because everything after it may read it. Then security, so it also wraps the responses Auth.js answers itself
// (/auth/signin, /auth/callback, /auth/session...) without calling resolve.
export const handle = sequence(handlePlatform, handleSecurity, handleAuth);

// Exported for tests so the response-header contract can be exercised
// without booting Auth.js. Production wiring uses `handle` above.
export const __securityHandlerForTests: Handle = handleSecurity;
export const __cspHeaderForTests = CSP_HEADER;
