import { beforeEach, describe, expect, it, vi } from 'vitest';

const teamMembers = vi.hoisted(() => ({ loadTeamMembers: vi.fn() }));
vi.mock('$lib/server/teamMembers', () => teamMembers);

import { GET } from '../+server';

type Event = Parameters<typeof GET>[0];

function call(query: string): { response: Promise<Response>; headers: Record<string, string> } {
	const headers: Record<string, string> = {};
	const url = new URL(`http://localhost/api/team-plan?${query}`);
	const response = GET({
		url,
		setHeaders: (set: Record<string, string>) => Object.assign(headers, set)
	} as unknown as Event) as Promise<Response>;
	return { response, headers };
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe('GET /api/team-plan', () => {
	it('keeps a full answer for five minutes', async () => {
		teamMembers.loadTeamMembers.mockResolvedValue({ members: [], missing: [], failed: [] });
		const { response, headers } = call('m=eu:tarren-mill:testchar');
		expect((await response).status).toBe(200);
		expect(headers['cache-control']).toBe('public, max-age=300, s-maxage=300');
	});

	it('keeps a characters-not-found answer, which a retry would not change', async () => {
		teamMembers.loadTeamMembers.mockResolvedValue({
			members: [],
			missing: ['eu:tarren-mill:testchar'],
			failed: []
		});
		const { response, headers } = call('m=eu:tarren-mill:testchar');
		expect((await response).status).toBe(200);
		expect(headers['cache-control']).toBe('public, max-age=300, s-maxage=300');
	});

	it('keeps nothing when a lookup failed, so Retry asks again', async () => {
		teamMembers.loadTeamMembers.mockResolvedValue({
			members: [],
			missing: ['eu:tarren-mill:testchar'],
			failed: ['eu:tarren-mill:testchar']
		});
		const { response, headers } = call('m=eu:tarren-mill:testchar');
		const res = await response;
		expect(res.status).toBe(200);
		expect(headers['cache-control']).toBe('no-store');
		expect((await res.json()).failed).toEqual(['eu:tarren-mill:testchar']);
	});

	it('looks each character up once', async () => {
		teamMembers.loadTeamMembers.mockResolvedValue({ members: [], missing: [], failed: [] });
		await call('m=eu:tarren-mill:testchar&m=EU:Tarren-Mill:Testchar').response;
		expect(teamMembers.loadTeamMembers).toHaveBeenCalledWith([
			{ region: 'eu', realm: 'tarren-mill', name: 'testchar' }
		]);
	});

	it('refuses a request with no characters, too many or a bad one', async () => {
		expect((await call('').response).status).toBe(400);
		const six = Array.from({ length: 6 }, (_, i) => `m=eu:tarren-mill:test${'abcdef'[i]}`);
		expect((await call(six.join('&')).response).status).toBe(400);
		expect((await call('m=nowhere').response).status).toBe(400);
		expect(teamMembers.loadTeamMembers).not.toHaveBeenCalled();
	});
});
