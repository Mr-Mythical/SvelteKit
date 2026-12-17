import type { Session } from '@auth/core/types';

const sessions = new WeakMap<App.Locals, Promise<Session | null>>();

/**
 * The signed-in session for this request, looked up at most once however many
 * loads ask for it. Auth.js keeps sessions in the database, so each
 * `locals.auth()` call is a query, and loads of one request run side by side.
 * `locals` is the same object for every load of a request, so it keys the copy.
 *
 * hooks.server.ts (`shareSessionLookup`) already makes every `locals.auth()`
 * and `locals.getSession()` call of a request, the root layout's included,
 * share one lookup, so this copy is that same lookup. A load that awaits
 * `parent()` (which runs the root load) can still take the session from there.
 */
export function requestSession(locals: App.Locals): Promise<Session | null> {
	let session = sessions.get(locals);
	if (!session) {
		session = Promise.resolve(locals.auth?.() ?? locals.getSession?.() ?? null).then(
			(found) => found ?? null
		);
		sessions.set(locals, session);
	}
	return session;
}
