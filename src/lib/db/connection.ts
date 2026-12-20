/**
 * Shared Postgres + Drizzle connection factory.
 *
 * Raid analytics and user/auth share one Postgres instance (`DATABASE_USER_URL`).
 *
 * Every query of a request shares that request's client. Opening a connection
 * (TLS, then signing in to Postgres) takes about three times as long as a
 * query on an open one, and a page makes several queries. A client is never
 * kept for a later request: a Worker may not use a connection that another
 * request opened, which was the "every other request" failure this module
 * once had. No pooling across requests, and short timeouts.
 *
 * A request's client is not ended when the response is sent. Work the request
 * hands to `waitUntil` (a leaderboard build, supporter checks, guild lookups)
 * and data a page streams in after its first bytes still query on it, and
 * postgres.js refuses every query once `end()` has been called. The runtime
 * drops a request's sockets when the request and its `waitUntil` work are
 * done; until then `idle_timeout` closes a connection that has sat unused for
 * 5 seconds, and `max_lifetime` any connection after 30.
 */
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { building } from '$app/env';
import { getRequestEvent } from '$app/server';
import { env } from '$lib/server/privateEnv';
import { logServerError } from '../server/logger';

interface CreateDbOptions {
	/** e.g. 'raid' or 'user' — used in error messages and log scope. */
	label: string;
}

/**
 * Connections a request may have open at once: queries that a page starts
 * together run side by side on two. More would each cost a sign-in, and a
 * Worker may have six connections of any kind open.
 */
const REQUEST_CONNECTIONS = 2;

function connect(connectionString: string, connections: number) {
	const client = postgres(connectionString, {
		// A pooler in transaction mode, such as Supabase's, runs each
		// transaction on whichever server connection is free, so a statement
		// prepared on one would be unknown on the next.
		prepare: false,
		max: connections,
		idle_timeout: 5,
		connect_timeout: 10,
		onnotice: () => {},
		// No lookup of the database's array types after connecting: one round
		// trip less on every new connection, and no query here needs them.
		fetch_types: false,
		max_lifetime: 30,
		// One query at a time on each connection. postgres.js 4 sends the next one
		// before the last is answered, and Supabase's pooler loses such answers
		// before its version 2.10, which would leave the page waiting for good.
		max_pipeline: 1
	});

	return drizzle(client);
}

/**
 * The client of each request in progress, found by the request's `locals`:
 * one object for the whole request, in hooks, loads, actions and endpoints,
 * and gone with the request.
 */
const requestClients = new WeakMap<object, ReturnType<typeof connect>>();

/** What stands for the request in progress; null outside one (a test, a script). */
function currentRequest(): object | null {
	try {
		return getRequestEvent().locals;
	} catch {
		return null;
	}
}

export function createDrizzlePostgres({ label }: CreateDbOptions) {
	if (building) {
		throw new Error(`${label} database not available during build time`);
	}

	const connectionString = env.DATABASE_USER_URL;
	if (!connectionString) {
		throw new Error('DATABASE_USER_URL is not defined in environment variables.');
	}

	try {
		const request = currentRequest();
		if (!request) return connect(connectionString, 1);

		let db = requestClients.get(request);
		if (!db) {
			db = connect(connectionString, REQUEST_CONNECTIONS);
			requestClients.set(request, db);
		}
		return db;
	} catch (error) {
		logServerError(`db/${label}`, 'database initialization failed', error);
		throw new Error(
			`Failed to initialize ${label} database connection: ${error instanceof Error ? error.message : 'Unknown error'}`,
			{ cause: error }
		);
	}
}
