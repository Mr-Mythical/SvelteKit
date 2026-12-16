import { createDrizzlePostgres } from './connection';

/** User/auth queries against the unified database. */
function getUserDb() {
	return createDrizzlePostgres({ label: 'user' });
}

/**
 * A database handle. Within a request every `getUserDb()` already returns the
 * request's one client (two connections), so passing a handle there changes
 * nothing. Pass one to share a client outside a request (a script, a test),
 * where each `getUserDb()` opens a new one.
 */
export type UserDb = ReturnType<typeof getUserDb>;
/** The same, or the handle of a transaction running on it. */
export type UserDbOrTx = UserDb | Parameters<Parameters<UserDb['transaction']>[0]>[0];

export { getUserDb };
