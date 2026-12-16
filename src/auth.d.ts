// The database session strategy always gives a signed-in session a user with
// an id, so the app reads `session.user.id` without checking for undefined.
// The BattleTag is the user's `name` (see the Battle.net profile mapping in
// src/auth.ts), so no separate field is declared for it.
declare module '@auth/core/types' {
	interface Session {
		user: User;
	}

	interface User {
		id: string;
		name?: string | null;
		email?: string | null;
		image?: string | null;
	}
}
