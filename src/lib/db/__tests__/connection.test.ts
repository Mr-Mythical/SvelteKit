import { beforeEach, describe, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => ({ current: null as { locals: object } | null }));
const opened = vi.hoisted(() => [] as Array<{ url: string; max: number }>);
const options = vi.hoisted(() => [] as Array<Record<string, unknown>>);

vi.mock('$app/env', () => ({ building: false }));
vi.mock('$app/server', () => ({
	getRequestEvent: () => {
		if (!request.current) throw new Error('not in a request');
		return request.current;
	}
}));
vi.mock('$lib/server/privateEnv', () => ({ env: { DATABASE_USER_URL: 'postgres://db' } }));
vi.mock('postgres', () => ({
	default: (url: string, given: { max: number }) => {
		const client = { url, max: given.max };
		opened.push(client);
		options.push(given);
		return client;
	}
}));
vi.mock('drizzle-orm/postgres-js', () => ({ drizzle: (client: unknown) => ({ client }) }));
vi.mock('../../server/logger', () => ({ logServerError: vi.fn() }));

import { createDrizzlePostgres } from '../connection';

beforeEach(() => {
	request.current = null;
	opened.length = 0;
});

describe('the database client', () => {
	it('is one for every query of a request', () => {
		request.current = { locals: {} };
		const first = createDrizzlePostgres({ label: 'user' });
		const second = createDrizzlePostgres({ label: 'raid' });
		expect(second).toBe(first);
		expect(opened).toEqual([{ url: 'postgres://db', max: 2 }]);
	});

	it('is found again from another copy of the request event', () => {
		const locals = {};
		request.current = { locals };
		const first = createDrizzlePostgres({ label: 'user' });
		// A load function gets its own event object, with the request's locals.
		request.current = { locals };
		expect(createDrizzlePostgres({ label: 'user' })).toBe(first);
	});

	it('is never shared between requests', () => {
		request.current = { locals: {} };
		const first = createDrizzlePostgres({ label: 'user' });
		request.current = { locals: {} };
		const second = createDrizzlePostgres({ label: 'user' });
		expect(second).not.toBe(first);
		expect(opened).toHaveLength(2);
	});

	it('is a new one each time outside a request, with one connection', () => {
		const first = createDrizzlePostgres({ label: 'user' });
		const second = createDrizzlePostgres({ label: 'user' });
		expect(second).not.toBe(first);
		expect(opened).toEqual([
			{ url: 'postgres://db', max: 1 },
			{ url: 'postgres://db', max: 1 }
		]);
	});
});

describe('the client options', () => {
	it('prepare no statements and skip the type lookup on connect', () => {
		createDrizzlePostgres({ label: 'user' });
		expect(options.at(-1)).toMatchObject({ prepare: false, fetch_types: false });
	});

	it('send one query at a time, since an older Supabase pooler never answers a second', () => {
		createDrizzlePostgres({ label: 'user' });
		expect(options.at(-1)).toMatchObject({ max_pipeline: 1 });
	});
});
