import { apiError } from './apiResponses';

interface AuthLocals {
	getSession?: () => Promise<{ user?: { id?: string } } | null | undefined>;
	/** Set by auth.ts when Auth.js failed to look the session up (see logAuthError). */
	sessionLookupFailed?: boolean;
}

export interface AuthenticatedSession {
	user: { id: string };
}

/**
 * Resolves the current session and returns either:
 * - `{ session }` when the user is authenticated, or
 * - `{ response }` carrying a 401 `{ error }` response that the handler should
 *   return immediately, or a 503 when the session could not be looked up
 *   (the database failed), so clients do not treat an outage as signed out.
 *
 * Standardizing on this helper means every protected endpoint surfaces auth
 * failures with the same status (`401`) and shape (`{ error }`), so clients
 * can branch on `response.status === 401` instead of inspecting payloads.
 *
 * Usage:
 * ```ts
 * const auth = await requireSession(locals);
 * if ('response' in auth) return auth.response;
 * const userId = auth.session.user.id;
 * ```
 */
export async function requireSession(
	locals: AuthLocals
): Promise<{ session: AuthenticatedSession } | { response: Response }> {
	const session = await locals.getSession?.();
	if (!session?.user?.id) {
		// Auth.js answers "no session" when its database lookup throws. Report
		// that as a server problem, not as a visitor who is not signed in.
		if (locals.sessionLookupFailed) {
			return { response: apiError('Could not check your sign-in. Try again shortly.', 503) };
		}
		return { response: apiError('Not authenticated', 401) };
	}
	return { session: { user: { id: session.user.id } } };
}
