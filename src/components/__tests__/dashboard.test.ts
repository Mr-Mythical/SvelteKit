import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/svelte';
import type { Dashboard as DashboardData } from '$lib/account/types';
import Dashboard from '../home/dashboard.svelte';

vi.mock('$app/navigation', () => ({ invalidate: vi.fn() }));

const thrall = {
	key: 'eu:tarren-mill:thrall',
	name: 'Thrall',
	region: 'eu',
	realm: 'tarren-mill',
	realmName: 'Tarren Mill',
	className: 'Shaman',
	level: 90,
	score: 2533,
	href: '/character/eu/tarren-mill/thrall'
};
const velen = {
	...thrall,
	key: 'eu:draenor:velen',
	name: 'Velen',
	realmName: 'Draenor',
	score: 2440
};

function dashboard(overrides: Partial<DashboardData> = {}): DashboardData {
	return {
		characters: [thrall, velen],
		main: {
			...thrall,
			stale: false,
			summary: {
				score: 2533.4,
				weekGain: 21.5,
				hasMythicPlus: true,
				week: {
					keys: 5,
					more: false,
					best: 14,
					vaultSlots: 2,
					vaultLevels: [14, 11],
					nextReset: '2026-12-09T04:00:00.000Z'
				},
				goal: { target: 2600, start: 2400, progress: 0.67, achieved: false },
				target: { label: 'Your goal', score: 2600, goal: true },
				nextKeys: [
					{ dungeon: 'Murder Row', shortName: 'MR', fromLevel: 11, toLevel: 13, gain: 31.2 },
					{ dungeon: "Kings' Rest", shortName: 'KR', fromLevel: 11, toLevel: 12, gain: 15.4 }
				],
				planKeys: 2,
				reachable: true,
				title: {
					cutoff: 4133.6,
					gap: 1600.2,
					inRange: false,
					projectedGap: 1606.6,
					projected: 4140,
					projectedAt: '2027-01-04T10:00:00.000Z',
					toSeasonEnd: false
				}
			}
		},
		team: null,
		...overrides
	};
}

beforeEach(() => {
	vi.spyOn(globalThis, 'fetch');
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('Dashboard', () => {
	it("shows the main's score, Great Vault, next keys and title distance", () => {
		const { container } = render(Dashboard, { dashboard: dashboard() });
		expect(screen.getByRole('link', { name: 'Thrall' })).toHaveAttribute(
			'href',
			'/character/eu/tarren-mill/thrall'
		);
		expect(screen.getByText('2,533.4')).toBeInTheDocument();
		expect(screen.getByText('+21.5 this week')).toBeInTheDocument();
		expect(screen.getByText('3 more keys for slot 3 · now +14, +11')).toBeInTheDocument();
		expect(screen.getByRole('img', { name: '2 of 3 dungeon slots unlocked' })).toBeInTheDocument();
		expect(container.querySelectorAll('.pip.on')).toHaveLength(2);
		expect(screen.getByText('toward your goal of 2,600')).toBeInTheDocument();
		const keys = [...container.querySelectorAll('.keys li')].map((li) =>
			li.textContent?.replace(/\s+/g, ' ').trim()
		);
		expect(keys).toEqual(['+13 Murder Row +31', "+12 Kings' Rest +15"]);
		expect(screen.getByText('Goal 2,600: 67% of the way')).toBeInTheDocument();
		expect(screen.getByText('1,600')).toBeInTheDocument();
		expect(screen.getByText('Cutoff 4,133.6, about 4,140 by Jan 4')).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'This week in Mythic+' })).toHaveAttribute(
			'href',
			'/week?region=eu'
		);
	});

	it('offers the other characters as the main', () => {
		render(Dashboard, { dashboard: dashboard() });
		const select = screen.getByLabelText('Main character') as HTMLSelectElement;
		expect([...select.options].map((o) => o.textContent)).toEqual([
			'Thrall · Tarren Mill · 2,533',
			'Velen · Draenor · 2,440'
		]);
		expect(select.value).toBe('eu:tarren-mill:thrall');
	});

	it("looks up the saved team's best key", async () => {
		vi.mocked(fetch).mockResolvedValue(
			new Response(
				JSON.stringify({
					members: [
						{
							region: 'eu',
							realm: 'tarren-mill',
							name: 'Thrall',
							className: 'Shaman',
							score: 2533,
							runs: []
						}
					],
					missing: []
				})
			)
		);
		render(Dashboard, {
			dashboard: dashboard({
				team: {
					code: 'ABCDEF',
					name: 'Tuesday group',
					members: ['eu:tarren-mill:thrall'],
					level: 12,
					path: '/t/ABCDEF'
				}
			})
		});
		expect(screen.getByText('Team: Tuesday group')).toBeInTheDocument();
		await waitFor(() =>
			expect(screen.getByText(/score across 1 of 1 character/)).toBeInTheDocument()
		);
		expect(fetch).toHaveBeenCalledWith('/api/team-plan?m=eu%3Atarren-mill%3Athrall');
		expect(screen.getByRole('link', { name: 'Open the team plan' })).toHaveAttribute(
			'href',
			'/t/ABCDEF'
		);
	});

	it('asks to load characters when the account has none', () => {
		render(Dashboard, { dashboard: { characters: [], main: null, team: null } });
		expect(screen.getByRole('button', { name: 'Load from Battle.net' })).toBeInTheDocument();
	});
});
