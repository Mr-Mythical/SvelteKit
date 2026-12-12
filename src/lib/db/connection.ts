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
 */
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { building } from '$app/environment';
import { getRequestEvent } from '$app/server';
import { env } from '$env/dynamic/private';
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
		// Disable all caching and state management — see module doc.
		prepare: false,
		max: connections,
		idle_timeout: 5,
		connect_timeout: 10,
		transform: undefined,
		types: {},
		onnotice: () => {},
		debug: false,
		fetch_types: false,
		max_lifetime: 30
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
			`Failed to initialize ${label} database connection: ${error instanceof Error ? error.message : 'Unknown error'}`
		);
	}
}
