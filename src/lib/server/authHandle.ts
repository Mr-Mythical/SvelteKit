import {
	Auth,
	createActionURL,
	isAuthAction,
	setEnvDefaults,
	skipCSRFCheck,
	type AuthConfig
} from '@auth/core';
import type { Session } from '@auth/core/types';
import type { RequestEvent } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { env } from '$lib/server/privateEnv';

/**
 * Auth.js for SvelteKit: the parts of @auth/sveltekit 1.11 this site uses.
 * That package does not work with SvelteKit 3 (it imports `base` from
 * $app/paths, which is gone). If a later release does, this file and
 * $lib/auth/client can be replaced by it.
 */

/** Where Auth.js answers. Also in $lib/auth/client. */
const BASE_PATH = '/auth';

export type SiteAuthConfig = Omit<AuthConfig, 'raw'>;

function withDefaults(config: SiteAuthConfig): SiteAuthConfig {
	config.basePath = BASE_PATH;
	// SvelteKit already refuses form posts from other sites.
	config.skipCSRFCheck = skipCSRFCheck;
	setEnvDefaults(env, config);
	return config;
}

/** The visitor's session, or null. Also passes on the cookie Auth.js renews. */
async function readSession(event: RequestEvent, config: SiteAuthConfig): Promise<Session | null> {
	const { request, url, cookies } = event;
	const sessionUrl = createActionURL('session', url.protocol, request.headers, env, config);
	const response = (await Auth(
		new Request(sessionUrl, { headers: { cookie: request.headers.get('cookie') ?? '' } }),
		config
	)) as Response;

	for (const header of response.headers.getSetCookie()) {
		const { name, value, ...options } = cookies.parse(header);
		cookies.set(name, value ?? '', { path: '/', ...options });
	}

	const data = await response.json();
	if (!data || Object.keys(data).length === 0) return null;
	if (response.status === 200) return data as Session;
	throw new Error(data.message);
}

/**
 * Answers `/auth/*` and gives every request `locals.auth()` and
 * `locals.getSession()`, which are the same function. `config` is called for
 * each request, because the adapter holds that request's database client.
 */
export function createAuthHandle(config: () => SiteAuthConfig): Handle {
	return async ({ event, resolve }) => {
		if (building) {
			event.locals.auth ??= async () => null;
			event.locals.getSession ??= event.locals.auth;
			return resolve(event);
		}

		const authConfig = withDefaults(config());
		event.locals.auth ??= () => readSession(event, authConfig);
		event.locals.getSession ??= event.locals.auth;

		const { pathname } = event.url;
		if (pathname.startsWith(`${BASE_PATH}/`)) {
			const action = pathname.slice(BASE_PATH.length + 1).split('/')[0];
			if (isAuthAction(action)) return (await Auth(event.request, authConfig)) as Response;
		}
		return resolve(event);
	};
}
