import { afterEach, describe, expect, it, vi } from 'vitest';
import { readOnly } from '$lib/server/__tests__/readOnlyResponse';

// `dev` is read on every response, so each test can choose dev or production.
const environment = vi.hoisted(() => ({ dev: false }));
vi.mock('$app/environment', () => ({
	browser: false,
	building: false,
	version: 'test',
	get dev() {
		return environment.dev;
	}
}));

// Auth.js answers its own routes without calling resolve, like this. Like the
// real handle, it sets locals.auth and makes getSession the same function.
const authAnswer = vi.hoisted(() => ({
	response: null as Response | null,
	lookup: null as (() => Promise<unknown>) | null
}));
vi.mock('../auth', () => ({
	handle: async ({
		event,
		resolve
	}: {
		event: { locals: Record<string, unknown> };
		resolve: (event: unknown) => Promise<Response>;
	}) => {
		if (authAnswer.lookup) {
			event.locals.auth ??= authAnswer.lookup;
			event.locals.getSession ??= event.locals.auth;
		}
		return authAnswer.response ?? resolve(event);
	}
}));

// The real sequence() needs SvelteKit's request store; this one keeps only
// what these tests check: the handlers run in the order they are given.
type TestHandle = (input: {
	event: unknown;
	resolve: (event: unknown) => Promise<Response>;
}) => Promise<Response>;
vi.mock('@sveltejs/kit/hooks', () => ({
	sequence:
		(...handlers: TestHandle[]) =>
		({ event, resolve }: Parameters<TestHandle>[0]) => {
			const run = (i: number, current: unknown): Promise<Response> =>
				i === handlers.length
					? resolve(current)
					: handlers[i]({ event: current, resolve: (next) => run(i + 1, next) });
			return run(0, event);
		}
}));

import {
	__securityHandlerForTests,
	__cspHeaderForTests,
	handle,
	shareSessionLookup
} from '../hooks.server';

afterEach(() => {
	environment.dev = false;
	authAnswer.response = null;
	authAnswer.lookup = null;
});

const baseEvent = () =>
	({
		url: new URL('http://localhost/'),
		request: new Request('http://localhost/'),
		cookies: { get: vi.fn(), set: vi.fn() } as unknown,
		fetch: vi.fn() as unknown,
		getClientAddress: () => '127.0.0.1',
		locals: {} as App.Locals,
		params: {},
		platform: undefined,
		route: { id: null },
		setHeaders: vi.fn(),
		isDataRequest: false,
		isSubRequest: false
	}) as unknown as Parameters<typeof __securityHandlerForTests>[0]['event'];

describe('handleSecurity', () => {
	it('attaches the full set of security headers to every response', async () => {
		const response = await __securityHandlerForTests({
			event: baseEvent(),
			resolve: async () => new Response('hello')
		});

		expect(response.headers.get('Strict-Transport-Security')).toBe(
			'max-age=63072000; includeSubDomains; preload'
		);
		expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
		expect(response.headers.get('X-Frame-Options')).toBe('SAMEORIGIN');
		expect(response.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
		expect(response.headers.get('Content-Security-Policy')).toBe(__cspHeaderForTests);
	});

	it('passes the response body through unchanged', async () => {
		const response = await __securityHandlerForTests({
			event: baseEvent(),
			resolve: async () => new Response('the body')
		});
		expect(await response.text()).toBe('the body');
	});

	it('replaces a CSP header without a nonce, such as one passed on from fetch()', async () => {
		const response = await __securityHandlerForTests({
			event: baseEvent(),
			resolve: async () => {
				const r = new Response('hi');
				r.headers.set('Content-Security-Policy', "default-src 'none'");
				return r;
			}
		});
		expect(response.headers.get('Content-Security-Policy')).toBe(__cspHeaderForTests);
	});

	it("keeps the nonce policy SvelteKit's kit.csp put on a rendered page", async () => {
		const kitPolicy = "script-src 'self' 'strict-dynamic' 'nonce-abc123=='";
		const response = await __securityHandlerForTests({
			event: baseEvent(),
			resolve: async () => {
				const r = new Response('<html></html>');
				r.headers.set('Content-Security-Policy', kitPolicy);
				return r;
			}
		});
		expect(response.headers.get('Content-Security-Policy')).toBe(kitPolicy);
		expect(response.headers.get('X-Frame-Options')).toBe('SAMEORIGIN');
	});

	it('sets the headers on a copy of a response with read-only headers', async () => {
		// As Cloudflare's cache hands a kept response out.
		const kept = readOnly(
			new Response('png bytes', {
				headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' }
			})
		);
		const response = await __securityHandlerForTests({
			event: baseEvent(),
			resolve: async () => kept
		});

		expect(response.headers.get('Content-Security-Policy')).toBe(__cspHeaderForTests);
		expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
		expect(response.headers.get('X-Frame-Options')).toBe('SAMEORIGIN');
		expect(response.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
		// What the response came with stays.
		expect(response.status).toBe(200);
		expect(response.headers.get('Content-Type')).toBe('image/png');
		expect(response.headers.get('Cache-Control')).toBe('public, max-age=86400');
		expect(await response.text()).toBe('png bytes');
	});

	it('keeps a redirect with read-only headers a redirect', async () => {
		// Response.redirect() makes read-only headers in every runtime.
		const response = await __securityHandlerForTests({
			event: baseEvent(),
			resolve: async () => Response.redirect('https://mrmythical.com/gradient', 302)
		});
		expect(response.status).toBe(302);
		expect(response.headers.get('Location')).toBe('https://mrmythical.com/gradient');
		expect(response.headers.get('X-Frame-Options')).toBe('SAMEORIGIN');
	});

	it('sends no HSTS from the dev server, so localhost OAuth is not pinned to https', async () => {
		environment.dev = true;
		const response = await __securityHandlerForTests({
			event: baseEvent(),
			resolve: async () => new Response('hello')
		});
		expect(response.headers.get('Strict-Transport-Security')).toBeNull();
		expect(response.headers.get('Content-Security-Policy')).toBe(__cspHeaderForTests);
	});

	it('fills the nonce into the first chunk of a page only', async () => {
		let transform: ((input: { html: string; done: boolean }) => string) | undefined;
		const resolve = vi.fn(async (_event: unknown, options?: { transformPageChunk?: never }) => {
			transform = options?.transformPageChunk;
			return new Response('hi');
		});
		await __securityHandlerForTests({
			event: baseEvent(),
			resolve: resolve as unknown as Parameters<typeof __securityHandlerForTests>[0]['resolve']
		});
		expect(transform).toBeTypeOf('function');
		const head =
			'<head><script nonce="abc123==">x</script><script nonce=mm-script-nonce>y</script></head>';
		expect(transform!({ html: head, done: false })).toContain(
			'<script nonce="abc123==">y</script>'
		);
		// A later chunk is streamed data, never the head: it is passed on as it is.
		expect(transform!({ html: head, done: true })).toBe(head);
	});
});

describe('handle', () => {
	it('sets the security headers on responses Auth.js answers itself', async () => {
		authAnswer.response = Response.redirect('https://oauth.battle.net/authorize', 302);
		const response = await handle({
			event: baseEvent(),
			resolve: async () => new Response('page')
		});
		expect(response.status).toBe(302);
		expect(response.headers.get('Location')).toBe('https://oauth.battle.net/authorize');
		expect(response.headers.get('Content-Security-Policy')).toBe(__cspHeaderForTests);
		expect(response.headers.get('X-Frame-Options')).toBe('SAMEORIGIN');
		expect(response.headers.get('Strict-Transport-Security')).not.toBeNull();
	});

	it('sets the security headers on pages that go through to the app', async () => {
		const response = await handle({
			event: baseEvent(),
			resolve: async () => new Response('page')
		});
		expect(await response.text()).toBe('page');
		expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
	});
});

describe('session lookup', () => {
	// A made-up signed-in visitor.
	const session = { expires: '2027-01-01T00:00:00.000Z', user: { id: 'user-1', name: 'Testname' } };

	it('lets every load and endpoint of a request share one Auth.js lookup', async () => {
		const lookup = vi.fn(async () => session);
		authAnswer.lookup = lookup;
		const results: unknown[] = [];
		await handle({
			event: baseEvent(),
			resolve: async (event) => {
				const { locals } = event as { locals: App.Locals };
				// The root layout, a page load and requireSession, side by side.
				results.push(
					...(await Promise.all([locals.auth?.(), locals.getSession?.(), locals.auth?.()]))
				);
				results.push(await locals.getSession?.());
				return new Response('page');
			}
		});
		expect(lookup).toHaveBeenCalledTimes(1);
		expect(results).toEqual([session, session, session, session]);
	});

	it('does not share a lookup between requests', async () => {
		const lookup = vi.fn(async () => null);
		authAnswer.lookup = lookup;
		const page = async (event: unknown) => {
			await (event as { locals: App.Locals }).locals.auth?.();
			return new Response('page');
		};
		await handle({ event: baseEvent(), resolve: page });
		await handle({ event: baseEvent(), resolve: page });
		expect(lookup).toHaveBeenCalledTimes(2);
	});

	it('shares a failed lookup instead of retrying it for each caller', async () => {
		const locals = {} as App.Locals;
		const lookup = vi.fn(async () => {
			throw new Error('database down');
		});
		locals.auth = lookup;
		locals.getSession = lookup;
		shareSessionLookup(locals);
		await expect(locals.auth?.()).rejects.toThrow('database down');
		await expect(locals.getSession?.()).rejects.toThrow('database down');
		expect(lookup).toHaveBeenCalledTimes(1);
	});

	it('keeps a separate getSession its own single lookup', async () => {
		const locals = {} as App.Locals;
		const auth = vi.fn(async () => session);
		const getSession = vi.fn(async () => session);
		locals.auth = auth;
		locals.getSession = getSession;
		shareSessionLookup(locals);
		await Promise.all([
			locals.auth?.(),
			locals.auth?.(),
			locals.getSession?.(),
			locals.getSession?.()
		]);
		expect(auth).toHaveBeenCalledTimes(1);
		expect(getSession).toHaveBeenCalledTimes(1);
	});

	it('leaves locals alone when Auth.js set nothing', () => {
		const locals = {} as App.Locals;
		shareSessionLookup(locals);
		expect(locals).toEqual({});
	});
});

describe('CSP header', () => {
	const csp = __cspHeaderForTests;

	it('locks frame-ancestors to self', () => {
		expect(csp).toMatch(/frame-ancestors 'self'/);
	});

	it('forbids object embeds', () => {
		expect(csp).toMatch(/object-src 'none'/);
	});

	it('limits base-uri to self and allows Battle.net OAuth form-action', () => {
		expect(csp).toMatch(/base-uri 'self'/);
		expect(csp).toMatch(/form-action 'self'/);
		expect(csp).toMatch(/https:\/\/eu\.battle\.net/);
		expect(csp).toMatch(/https:\/\/oauth\.battle\.net/);
	});

	it('declares all the directives the app relies on', () => {
		for (const directive of [
			'default-src',
			'script-src',
			'worker-src',
			'style-src',
			'img-src',
			'font-src',
			'connect-src',
			'frame-src'
		]) {
			expect(csp).toContain(directive);
		}
	});

	it('allows same-origin and blob workers for loadout search', () => {
		expect(csp).toMatch(/worker-src 'self' blob:/);
	});

	it('lists no hosts that https: already allows', () => {
		for (const directive of csp.split('; ')) {
			if (!/(^| )https:( |$)/.test(directive)) continue;
			expect(directive).not.toMatch(/https:\/\//);
		}
	});
});
