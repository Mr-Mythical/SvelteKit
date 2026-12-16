import { describe, expect, it } from 'vitest';
import { MAX_TARGET_SCORE as CALCULATOR_MAX_TARGET } from '$lib/calculations/calculatorState';
import {
	MAX_JSON_BODY_BYTES,
	MAX_TARGET_SCORE,
	parseJsonBody,
	parseScoreGoalBody,
	parseRecentCharacterBody,
	parseRecentReportBody,
	parseCurrentStateBody
} from '../requestBody';

const makeRequest = (body: unknown, raw = false): Request => {
	const init = raw
		? { method: 'POST', body: body as BodyInit }
		: {
				method: 'POST',
				body: JSON.stringify(body),
				headers: { 'Content-Type': 'application/json' }
			};
	return new Request('http://localhost/api/test', init);
};

describe('parseJsonBody', () => {
	it('returns the validated value on a well-formed body', async () => {
		const req = makeRequest({ x: 1 });
		const result = await parseJsonBody(req, (body) => body as { x: number });
		expect(result).toEqual({ x: 1 });
	});

	it('returns a 400 Response on invalid JSON', async () => {
		const req = makeRequest('not-json', true);
		const result = await parseJsonBody(req, () => ({}));
		expect(result).toBeInstanceOf(Response);
		expect((result as Response).status).toBe(400);
	});

	it('returns a 400 Response when validation rejects the body', async () => {
		const req = makeRequest({ x: 1 });
		const result = await parseJsonBody(req, () => null);
		expect(result).toBeInstanceOf(Response);
		expect((result as Response).status).toBe(400);
	});

	it('refuses a body over the limit with a 413, without parsing it', async () => {
		const validate = () => ({});
		const big = makeRequest({ pad: 'x'.repeat(MAX_JSON_BODY_BYTES) });
		const result = await parseJsonBody(big, validate);
		expect((result as Response).status).toBe(413);

		const small = await parseJsonBody(makeRequest({ pad: 'x'.repeat(100) }), validate, {
			maxBytes: 50
		});
		expect((small as Response).status).toBe(413);
	});

	it('cuts off a large body sent without a Content-Length', async () => {
		const chunk = new TextEncoder().encode('[' + '1,'.repeat(1000));
		let sent = 0;
		const stream = new ReadableStream<Uint8Array>({
			pull(controller) {
				sent += 1;
				if (sent > 100) controller.close();
				else controller.enqueue(chunk);
			}
		});
		const req = new Request('http://localhost/api/test', {
			method: 'POST',
			body: stream,
			// @ts-expect-error Node needs this for a streamed body; browsers ignore it.
			duplex: 'half'
		});
		const result = await parseJsonBody(req, () => ({}), { maxBytes: 4096 });
		expect((result as Response).status).toBe(413);
		expect(sent).toBeLessThan(100);
	});
});

describe('parseScoreGoalBody', () => {
	it('stores the realm as its slug, whatever spelling was sent', () => {
		const goal = (realm: string) =>
			parseScoreGoalBody({ characterName: 'Testchar', realm, region: 'EU', targetScore: 3000 });
		expect(goal('Tarren Mill')).toMatchObject({ realm: 'tarren-mill', region: 'eu' });
		expect(goal('tarrenmill')).toMatchObject({ realm: 'tarren-mill' });
		expect(goal('Chants éternels')).toMatchObject({ realm: 'chants-éternels' });
	});
});

describe('parseRecentCharacterBody', () => {
	it('accepts well-formed input', () => {
		expect(
			parseRecentCharacterBody({ characterName: 'Bob', realm: 'Stormrage', region: 'us' })
		).toEqual({
			characterName: 'Bob',
			realm: 'Stormrage',
			region: 'us'
		});
	});

	it('rejects missing fields', () => {
		expect(parseRecentCharacterBody({ characterName: 'Bob', realm: 'Stormrage' })).toBeNull();
		expect(parseRecentCharacterBody({})).toBeNull();
		expect(parseRecentCharacterBody(null)).toBeNull();
	});

	it('rejects non-string fields', () => {
		expect(parseRecentCharacterBody({ characterName: 1, realm: 'r', region: 'us' })).toBeNull();
	});

	it('lowercases the region and refuses one outside us/eu/kr/tw', () => {
		expect(
			parseRecentCharacterBody({ characterName: 'Bob', realm: 'Stormrage', region: ' EU ' })
		).toMatchObject({ region: 'eu' });
		for (const region of ['cn', 'eu.example', 'xx']) {
			expect(
				parseRecentCharacterBody({ characterName: 'Bob', realm: 'Stormrage', region }),
				region
			).toBeNull();
		}
	});

	it('rejects empty strings and overlong strings', () => {
		expect(parseRecentCharacterBody({ characterName: '', realm: 'r', region: 'us' })).toBeNull();
		expect(
			parseRecentCharacterBody({ characterName: 'a'.repeat(65), realm: 'r', region: 'us' })
		).toBeNull();
	});
});

describe('parseRecentReportBody', () => {
	it('accepts a minimal report body', () => {
		expect(parseRecentReportBody({ code: 'abc', title: 'Run' })).toEqual({
			code: 'abc',
			title: 'Run',
			guild: undefined,
			owner: undefined
		});
	});

	it('accepts optional guild/owner with name fields', () => {
		expect(
			parseRecentReportBody({
				code: 'abc',
				title: 'Run',
				guild: { name: 'GuildA' },
				owner: { name: 'me' }
			})
		).toEqual({ code: 'abc', title: 'Run', guild: { name: 'GuildA' }, owner: { name: 'me' } });
	});

	it('rejects missing required fields', () => {
		expect(parseRecentReportBody({ code: '' })).toBeNull();
		expect(parseRecentReportBody({ title: 'T' })).toBeNull();
	});

	it('rejects guild/owner with non-string name', () => {
		expect(parseRecentReportBody({ code: 'abc', title: 't', guild: { name: 1 } })).toBeNull();
		expect(parseRecentReportBody({ code: 'abc', title: 't', owner: 'nope' })).toBeNull();
	});
});

describe('parseCurrentStateBody', () => {
	it('accepts a string urlParams under the cap', () => {
		expect(parseCurrentStateBody({ urlParams: '?a=1&b=2' })).toEqual({ urlParams: '?a=1&b=2' });
	});

	it('accepts empty string', () => {
		expect(parseCurrentStateBody({ urlParams: '' })).toEqual({ urlParams: '' });
	});

	it('rejects non-string urlParams', () => {
		expect(parseCurrentStateBody({ urlParams: 42 })).toBeNull();
	});

	it('rejects overlong urlParams', () => {
		expect(parseCurrentStateBody({ urlParams: 'a'.repeat(4097) })).toBeNull();
	});
});

describe('parseScoreGoalBody', () => {
	it('normalizes identity fields', async () => {
		const { parseScoreGoalBody } = await import('../requestBody');
		expect(
			parseScoreGoalBody({
				characterName: ' Thrall ',
				realm: 'Twisting Nether',
				region: 'EU',
				targetScore: 3000
			})
		).toEqual({
			characterName: 'thrall',
			realm: 'twisting-nether',
			region: 'eu',
			targetScore: 3000,
			className: null
		});
	});

	it('stores the realm slug whatever spelling was typed', async () => {
		const { parseScoreGoalBody } = await import('../requestBody');
		const realmOf = (realm: string) =>
			parseScoreGoalBody({ characterName: 'a', realm, region: 'eu', targetScore: 3000 })?.realm;
		expect(realmOf('TarrenMill')).toBe('tarren-mill');
		expect(realmOf('tarren-mill')).toBe('tarren-mill');
		expect(realmOf('Aggra (Português)')).toBe('aggra-português');
	});

	it('rejects bad regions and out-of-range targets', async () => {
		const { parseScoreGoalBody } = await import('../requestBody');
		const base = { characterName: 'a', realm: 'b', region: 'us' };
		expect(parseScoreGoalBody({ ...base, region: 'cn', targetScore: 3000 })).toBeNull();
		expect(parseScoreGoalBody({ ...base, targetScore: 0 })).toBeNull();
		expect(parseScoreGoalBody({ ...base, targetScore: 5001 })).toBeNull();
		expect(parseScoreGoalBody({ ...base, targetScore: MAX_TARGET_SCORE })).not.toBeNull();
		expect(parseScoreGoalBody({ ...base, targetScore: MAX_TARGET_SCORE + 1 })).toBeNull();
		expect(parseScoreGoalBody({ ...base, targetScore: 2500.5 })).toBeNull();
		expect(parseScoreGoalBody({ ...base, targetScore: '3000' })).toBeNull();
	});
});

describe('MAX_TARGET_SCORE', () => {
	it('is the cap the calculator and goal tracker use', () => {
		expect(MAX_TARGET_SCORE).toBe(CALCULATOR_MAX_TARGET);
	});
});
