import type { Session } from '@auth/core/types';

interface SessionUserFields {
	id?: string | null;
	name?: string | null;
	image?: string | null;
}

/**
 * The part of an Auth.js session the browser may see.
 *
 * With the database strategy Auth.js hands the session callback the raw
 * `sessions` row (including `sessionToken`, the value of the httpOnly cookie)
 * merged with the whole `users` row (including the e-mail address). The root
 * layout sends the session into every page's HTML, where any script on the
 * page could read it, so only what the app shows goes out: the user's id, the
 * name (their BattleTag, shown only to themselves) and the avatar, plus the
 * expiry.
 */
export function publicSession(
	session: { expires?: Session['expires'] | Date | null; user?: SessionUserFields | null } | null,
	user?: SessionUserFields | null
): Session | null {
	const source = user ?? session?.user;
	if (!session || !source?.id) return null;
	return {
		expires: session.expires as Session['expires'],
		user: { id: source.id, name: source.name ?? null, image: source.image ?? null }
	};
}
