import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
	rows: [] as unknown[],
	error: null as Error | null,
	where: vi.fn()
}));
vi.mock('$lib/db', () => {
	// The query builder chain the route uses, answering with `db.rows`.
	const chain = {
		select: () => chain,
		from: () => chain,
		where: (condition: unknown) => {
			db.where(condition);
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
	const url = new URL(`http://localhost/api/death-hotspots?${query}`);
	return GET({ url } as unknown as Event) as Promise<Response>;
}

beforeEach(() => {
	vi.clearAllMocks();
	db.rows = [];
	db.error = null;
});

describe('GET /api/death-hotspots', () => {
	it('returns the rows for a boss', async () => {
		db.rows = [{ time_seconds: 30, death_count: 2, sample_count: 40 }];
		const response = await call('bossId=3470&difficulty=5');
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual(db.rows);
		expect(db.where).toHaveBeenCalledOnce();
	});

	it.each(['abc', '12abc', '-3', '0', '1.5', '9999999999'])(
		'answers 400 for bossId=%s without querying',
		async (bossId) => {
			const response = await call(`bossId=${encodeURIComponent(bossId)}`);
			expect(response.status).toBe(400);
			expect(db.where).not.toHaveBeenCalled();
		}
	);

	it('answers 400 when bossId is missing', async () => {
		expect((await call('')).status).toBe(400);
	});

	it('never sends database error text to the client', async () => {
		db.error = new Error('connection to db.internal refused for user postgres');
		const response = await call('bossId=3470');
		expect(response.status).toBe(500);
		expect(await response.json()).toEqual({ error: 'Could not load the death hotspots.' });
	});
});
