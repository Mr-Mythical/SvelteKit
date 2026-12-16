import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

const db = vi.hoisted(() => ({
	rows: [] as unknown[],
	error: null as Error | null,
	where: null as unknown
}));
vi.mock('$lib/db', () => {
	const chain = {
		select: () => chain,
		from: () => chain,
		where: (where: unknown) => {
			db.where = where;
			return chain;
		},
		orderBy: () => (db.error ? Promise.reject(db.error) : Promise.resolve(db.rows))
	};
	return { getRaidDb: () => chain };
});
vi.mock('$lib/server/logger', () => ({
	handleApiError: (_scope: string, _error: unknown, message = 'Internal Server Error.') =>
		new Response(JSON.stringify({ error: message }), { status: 500 })
}));

import { GET } from '../+server';

type Event = Parameters<typeof GET>[0];

function call(query: string): Promise<Response> {
	const url = new URL(`http://localhost/api/spec-statistics?${query}`);
	return GET({ url } as unknown as Event) as Promise<Response>;
}

function whereQuery() {
	return new PgDialect().sqlToQuery(db.where as SQL);
}

beforeEach(() => {
	db.rows = [];
	db.error = null;
	db.where = null;
});

describe('GET /api/spec-statistics', () => {
	it('filters by encounter and difficulty as numbers', async () => {
		const response = await call('encounterId=3009&difficulty=5');
		expect(response.status).toBe(200);
		const { sql, params } = whereQuery();
		expect(sql).toContain('"encounter_id" = $');
		expect(sql).toContain('"difficulty" = $');
		expect(params).toEqual([3009, 5]);
	});

	it('leaves difficulty out when none is given', async () => {
		expect((await call('encounterId=3009')).status).toBe(200);
		expect(whereQuery().sql).not.toContain('difficulty');
	});

	it('refuses ids that are not positive whole numbers', async () => {
		for (const query of [
			'',
			'encounterId=abc',
			'encounterId=12abc',
			'encounterId=0',
			'encounterId=3009&difficulty=5x',
			'encounterId=3009&difficulty=-1'
		]) {
			db.where = null;
			expect((await call(query)).status, query).toBe(400);
			expect(db.where, query).toBeNull();
		}
	});

	it('never sends database error text to the client', async () => {
		db.error = new Error('relation "spec_statistics" does not exist');
		const response = await call('encounterId=3009');
		expect(response.status).toBe(500);
		expect(await response.json()).toEqual({ error: 'Could not load the spec statistics.' });
	});
});
