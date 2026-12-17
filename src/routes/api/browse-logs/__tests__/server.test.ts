import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

interface Captured {
	where?: SQL;
	limit?: number;
	offset?: number;
	orderBy?: unknown[];
}

const db = vi.hoisted(() => ({
	rows: [] as unknown[],
	total: 0,
	error: null as Error | null,
	page: {} as Captured,
	count: {} as Captured,
	calls: 0
}));

vi.mock('$lib/db', () => ({
	getRaidDb: () => ({
		select: (fields: Record<string, unknown>) => {
			db.calls += 1;
			const isCount = 'total' in fields;
			const captured: Captured = {};
			if (isCount) db.count = captured;
			else db.page = captured;
			const answer = () => {
				if (db.error) return Promise.reject(db.error);
				return Promise.resolve(isCount ? [{ total: db.total }] : db.rows);
			};
			const chain = {
				from: () => chain,
				innerJoin: () => chain,
				where: (where: SQL) => {
					captured.where = where;
					return isCount ? answer() : chain;
				},
				orderBy: (...order: unknown[]) => {
					captured.orderBy = order;
					return chain;
				},
				limit: (limit: number) => {
					captured.limit = limit;
					return chain;
				},
				offset: (offset: number) => {
					captured.offset = offset;
					return answer();
				}
			};
			return chain;
		}
	})
}));
vi.mock('$lib/server/logger', () => ({
	handleApiError: (_scope: string, _error: unknown, message = 'Internal Server Error.') =>
		new Response(JSON.stringify({ error: message }), { status: 500 })
}));

import { POST } from '../+server';

type Event = Parameters<typeof POST>[0];

const dialect = new PgDialect();
function render(where: SQL | undefined) {
	return dialect.sqlToQuery(where!);
}

function call(body: unknown): Promise<Response> {
	const request = new Request('http://localhost/api/browse-logs', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: typeof body === 'string' ? body : JSON.stringify(body)
	});
	return POST({ request } as unknown as Event) as Promise<Response>;
}

const ROW = {
	reportCode: 'AbCd1234',
	fightId: 7,
	encounterId: 3009,
	encounterName: 'Made-up Boss',
	lastUpdated: new Date(1_700_000_000_000),
	fightDuration: 245_500,
	specIcons: ['Priest-Holy', 'Shaman-Restoration']
};

beforeEach(() => {
	db.rows = [];
	db.total = 0;
	db.error = null;
	db.page = {};
	db.count = {};
	db.calls = 0;
});

describe('POST /api/browse-logs', () => {
	it('pages and counts in the database and maps each row', async () => {
		db.rows = [ROW];
		db.total = 31;
		const response = await call({ bossId: 3009, page: 3, limit: 10 });
		expect(response.status).toBe(200);
		const body = await response.json();
		expect(body.total).toBe(31);
		expect(body.page).toBe(3);
		expect(body.limit).toBe(10);
		expect(body.logs).toEqual([
			expect.objectContaining({
				log_code: 'AbCd1234',
				fight_id: 7,
				title: 'Made-up Boss',
				duration_seconds: 245,
				healer_composition: ['Priest-Holy', 'Shaman-Restoration'],
				log_url: 'https://www.warcraftlogs.com/reports/AbCd1234#fight=7',
				start_time: 1_700_000_000_000,
				end_time: 1_700_000_245_500
			})
		]);
		expect(db.page.limit).toBe(10);
		expect(db.page.offset).toBe(20);
		// The count and the page use the same filter.
		expect(render(db.count.where)).toEqual(render(db.page.where));
	});

	it('uses page 1 and 10 rows by default', async () => {
		const body = await (await call({})).json();
		expect(body).toEqual({ logs: [], total: 0, page: 1, limit: 10 });
		expect(db.page.limit).toBe(10);
		expect(db.page.offset).toBe(0);
	});

	it('filters healer specs in SQL with a jsonb containment', async () => {
		await call({ healerSpecs: ['Priest-Holy', 'Druid-Restoration'] });
		const query = render(db.page.where);
		expect(query.sql).toContain('@> $');
		expect(query.sql).toContain('::jsonb');
		expect(query.params).toContain(JSON.stringify(['Priest-Holy', 'Druid-Restoration']));
	});

	it('takes durations in seconds and compares them with the stored milliseconds', async () => {
		// The log browser sends minutes * 60; fight_duration is in milliseconds.
		await call({ minDuration: 60, maxDuration: 300 });
		const query = render(db.page.where);
		expect(query.sql).toContain('"fight_duration" >= $');
		expect(query.sql).toContain('"fight_duration" <= $');
		expect(query.params).toContain(60_000);
		expect(query.params).toContain(300_000);
		expect(query.params).not.toContain(60);
		expect(query.params).not.toContain(300);
	});

	it('accepts a duration of exactly one day', async () => {
		const response = await call({ maxDuration: 86_400 });
		expect(response.status).toBe(200);
		expect(render(db.page.where).params).toContain(86_400_000);
	});

	it.each([
		['not JSON', '{oops'],
		['an array', []],
		['healerSpecs as a string', { healerSpecs: 'Priest-Holy' }],
		['a non-string spec', { healerSpecs: ['Priest-Holy', 3] }],
		['too many specs', { healerSpecs: Array.from({ length: 11 }, (_, i) => `spec-${i}`) }],
		['a negative page', { page: -1 }],
		['page 0', { page: 0 }],
		['a fractional page', { page: 1.5 }],
		['a limit over 50', { limit: 51 }],
		['a text bossId', { bossId: 'abc' }],
		['a fractional duration', { minDuration: 1.5 }],
		['a negative duration', { maxDuration: -10 }],
		['a duration over a day', { minDuration: 86_401 }],
		['a duration in milliseconds', { maxDuration: 300_000 }]
	])('answers 400 for %s without querying', async (_label, body) => {
		const response = await call(body);
		expect(response.status).toBe(400);
		expect(db.calls).toBe(0);
	});

	it('never sends database error text to the client', async () => {
		db.error = new Error('connect ECONNREFUSED db.internal:5432 user postgres');
		const response = await call({});
		expect(response.status).toBe(500);
		expect(await response.json()).toEqual({ error: 'Could not load the logs.' });
	});
});
