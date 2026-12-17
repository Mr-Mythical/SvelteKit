import { describe, expect, it } from 'vitest';
import { GET } from '../+server';
import { MAX_PLANNABLE_SCORE } from '$lib/calculations/calculatorState';

type Event = Parameters<typeof GET>[0];

async function call(query: string): Promise<Response> {
	const url = new URL(`http://localhost/api/calculate-runs?${query}`);
	return (await GET({ url } as unknown as Event)) as Response;
}

describe('GET /api/calculate-runs', () => {
	it('lays out the keys for a target score', async () => {
		const response = await call('score=2500');
		expect(response.status).toBe(200);
		const body = await response.json();
		expect(body.targetScore).toBe(2500);
		expect(body.breakdown.length).toBeGreaterThan(0);
		expect(body.totalScore).toBeGreaterThanOrEqual(2500);
	});

	it('plans the highest score it accepts', async () => {
		const response = await call(`score=${MAX_PLANNABLE_SCORE}`);
		expect(response.status).toBe(200);
		expect((await response.json()).breakdown.length).toBeGreaterThan(0);
	});

	it('refuses zero, nonsense and targets past the top with a 400 that names the range', async () => {
		for (const score of [
			'0',
			'12abc',
			'1e15',
			'-5',
			'1500.5',
			' 100',
			`${MAX_PLANNABLE_SCORE + 1}`
		]) {
			const response = await call(`score=${encodeURIComponent(score)}`);
			expect(response.status, score).toBe(400);
			expect((await response.json()).error).toContain(`from 1 to ${MAX_PLANNABLE_SCORE}`);
		}
	});

	it('asks for a missing score', async () => {
		expect((await call('')).status).toBe(400);
	});
});
