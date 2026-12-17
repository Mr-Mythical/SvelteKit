import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

const captured = vi.hoisted(() => ({ where: null as unknown, order: null as unknown }));

vi.mock('$lib/db', () => {
	const chain = {
		select: () => chain,
		from: () => chain,
		where: (where: unknown) => {
			captured.where = where;
			return chain;
		},
		orderBy: (order: unknown) => {
			captured.order = order;
			return chain;
		},
		limit: async () => []
	};
	return { getRaidDb: () => chain };
});
vi.mock('$lib/server/logger', () => ({
	handleApiError: () =>
		new Response(JSON.stringify({ error: 'Internal Server Error.' }), { status: 500 })
}));

import { GET } from '../+server';

type Event = Parameters<typeof GET>[0];

async function call(query: string): Promise<Response> {
	const url = new URL(`http://localhost/api/spec-top-players?${query}`);
	return (await GET({ url } as unknown as Event)) as Response;
}

function whereSql(): string {
	return new PgDialect().sqlToQuery(captured.where as SQL).sql;
}

const BASE = 'encounterId=3009&specIcon=Paladin-Holy';

beforeEach(() => {
	captured.where = null;
	captured.order = null;
});

describe('GET /api/spec-top-players', () => {
	it('ranks kills only by default', async () => {
		expect((await call(BASE)).status).toBe(200);
		expect(whereSql()).toContain('"is_kill" = $');
	});

	it('reads kills_wipes and all as every fight', async () => {
		for (const filter of ['kills_wipes', 'all']) {
			expect((await call(`${BASE}&fightFilter=${filter}`)).status).toBe(200);
			expect(whereSql(), filter).not.toContain('is_kill');
		}
	});

	it('adds the death filter for kills_no_deaths', async () => {
		await call(`${BASE}&fightFilter=kills_no_deaths`);
		expect(whereSql()).toContain('"death_count" = $');
	});

	it('refuses unknown filters, metrics and numbers instead of guessing', async () => {
		for (const query of [
			`${BASE}&fightFilter=kills`,
			`${BASE}&metric=tps`,
			'encounterId=abc&specIcon=Paladin-Holy',
			`${BASE}&difficulty=5x`,
			`${BASE}&difficulty=0`,
			'encounterId=0&specIcon=Paladin-Holy',
			'specIcon=Paladin-Holy'
		]) {
			captured.where = null;
			expect((await call(query)).status, query).toBe(400);
			expect(captured.where, query).toBeNull();
		}
	});
});
