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
	const url = new URL(`http://localhost/api/damage-average?${query}`);
	return GET({ url } as unknown as Event) as Promise<Response>;
}

beforeEach(() => {
	vi.clearAllMocks();
	db.rows = [];
	db.error = null;
});

describe('GET /api/damage-average', () => {
	it('returns each row with its real sample count', async () => {
		db.rows = [
			{
				time_seconds: 0,
				avg_damage: 100,
				std_dev: 10,
				sample_count: 2,
				confidence_interval: 4,
				encounter_id: 3470
			},
			{
				time_seconds: 1,
				avg_damage: 120,
				std_dev: 12,
				sample_count: 40,
				confidence_interval: 3,
				encounter_id: 3470
			}
		];
		const response = await call('bossId=3470&difficulty=5');
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual([
			{ time_seconds: 0, avg: 100, std: 10, n: 2, ci: 4, encounter_id: 3470 },
			{ time_seconds: 1, avg: 120, std: 12, n: 40, ci: 3, encounter_id: 3470 }
		]);
	});

	it('keeps a row without a sample count, as the chart did before', async () => {
		db.rows = [
			{
				time_seconds: 0,
				avg_damage: 100,
				std_dev: 10,
				sample_count: null,
				confidence_interval: 4,
				encounter_id: 3470
			}
		];
		const [row] = await (await call('bossId=3470')).json();
		expect(row.n).toBe(5);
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
		db.error = new Error('invalid input syntax for type integer; host db.internal user postgres');
		const response = await call('bossId=3470');
		expect(response.status).toBe(500);
		expect(await response.json()).toEqual({ error: 'Could not load the damage averages.' });
	});

	describe('edge cache', () => {
		function fakeCache() {
			const store = new Map<string, Response>();
			return {
				store,
				match: vi.fn(async (key: string) => store.get(key)?.clone()),
				put: vi.fn(async (key: string, response: Response) => {
					store.set(key, response);
				})
			};
		}
		const ROW = {
			time_seconds: 0,
			avg_damage: 100,
			std_dev: 10,
			sample_count: 9,
			confidence_interval: 4,
			encounter_id: 3470
		};

		function callWith(query: string, cache: ReturnType<typeof fakeCache>) {
			const url = new URL(`http://localhost/api/damage-average?${query}`);
			const waitUntil = vi.fn();
			const platform = { caches: { default: cache }, ctx: { waitUntil } };
			return {
				waitUntil,
				response: GET({ url, platform } as unknown as Event) as Promise<Response>
			};
		}

		it('keeps the answer per boss and difficulty for a few hours', async () => {
			const cache = fakeCache();
			db.rows = [ROW];
			const { response, waitUntil } = callWith('bossId=3470&difficulty=4', cache);
			expect((await response).status).toBe(200);
			expect(waitUntil).toHaveBeenCalledOnce();
			await waitUntil.mock.calls[0][0];
			const [key, copy] = cache.put.mock.calls[0];
			expect(key).toBe('http://localhost/api/damage-average?bossId=3470&difficulty=4&cache=1');
			expect(copy.headers.get('cache-control')).toBe('public, max-age=10800');
		});

		it('answers from the cache without opening the database', async () => {
			const cache = fakeCache();
			db.rows = [ROW];
			const first = callWith('bossId=3470&difficulty=5', cache);
			await first.response;
			await first.waitUntil.mock.calls[0][0];
			vi.clearAllMocks();

			// The extra query parameter must not split the cache.
			const second = callWith('difficulty=5&bossId=3470&x=1', cache);
			const response = await second.response;
			expect(response.status).toBe(200);
			expect(db.where).not.toHaveBeenCalled();
			expect(response.headers.get('cache-control')).toBeNull();
			expect(await response.json()).toEqual([
				{ time_seconds: 0, avg: 100, std: 10, n: 9, ci: 4, encounter_id: 3470 }
			]);
		});

		it('keeps an empty answer only briefly', async () => {
			const cache = fakeCache();
			const { response, waitUntil } = callWith('bossId=3470', cache);
			await response;
			await waitUntil.mock.calls[0][0];
			expect(cache.put.mock.calls[0][1].headers.get('cache-control')).toBe('public, max-age=900');
		});

		it('does not keep a failed answer', async () => {
			const cache = fakeCache();
			db.error = new Error('down');
			const { response } = callWith('bossId=3470', cache);
			expect((await response).status).toBe(500);
			expect(cache.put).not.toHaveBeenCalled();
		});
	});
});
