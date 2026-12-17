import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { invalidate } from '$app/navigation';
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

type Summary = NonNullable<NonNullable<DashboardData['main']>['summary']>;

/** The default dashboard with parts of the main's summary replaced. */
function withSummary(change: (summary: Summary) => Summary): DashboardData {
	const base = dashboard();
	return { ...base, main: { ...base.main!, summary: change(base.main!.summary!) } };
}

const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim();

beforeEach(() => {
	vi.spyOn(globalThis, 'fetch');
	// Before the default reset, so the countdown runs as usual.
	vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-08T04:00:00.000Z'));
	vi.mocked(invalidate).mockReset();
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
		expect(screen.getByText('1,600.2')).toBeInTheDocument();
		expect(screen.getByText('Cutoff 4,133.6, about 4,140 by 4 Jan')).toBeInTheDocument();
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

	it('puts the select back on the shown main when the switch fails', async () => {
		vi.mocked(fetch).mockResolvedValue(new Response('no', { status: 500 }));
		render(Dashboard, { dashboard: dashboard() });
		const select = screen.getByLabelText('Main character') as HTMLSelectElement;
		select.value = 'eu:draenor:velen';
		await fireEvent.change(select);
		expect(await screen.findByRole('alert')).toHaveTextContent("Your main couldn't be changed");
		expect(select.value).toBe('eu:tarren-mill:thrall');
	});

	it('says when the numbers are an older copy', () => {
		const base = dashboard();
		render(Dashboard, { dashboard: { ...base, main: { ...base.main!, stale: true } } });
		expect(screen.getByText(/These numbers may be out of date\./)).toBeInTheDocument();
	});

	it('does not mention an older copy when the numbers are fresh', () => {
		render(Dashboard, { dashboard: dashboard() });
		expect(screen.queryByText(/may be out of date/)).toBeNull();
	});

	it('counts down to the reset', () => {
		const { container } = render(Dashboard, { dashboard: dashboard() });
		const notes = [...container.querySelectorAll('.tile-note')].map(text);
		expect(notes).toContain('Resets in 1d 0h');
		expect(invalidate).not.toHaveBeenCalled();
	});

	it('loads the new week once the reset has passed', async () => {
		vi.mocked(Date.now).mockReturnValue(Date.parse('2026-12-09T04:01:00.000Z'));
		const { container } = render(Dashboard, { dashboard: dashboard() });
		const notes = [...container.querySelectorAll('.tile-note')].map(text);
		expect(notes).toContain('The week has reset. Loading the new week…');
		expect(notes.some((note) => note?.includes('Resets in'))).toBe(false);
		await waitFor(() => expect(invalidate).toHaveBeenCalledWith('app:dashboard'));
		expect(invalidate).toHaveBeenCalledTimes(1);
	});

	describe('reloading after the reset', () => {
		const reset = Date.parse('2026-12-09T04:00:00.000Z');

		beforeEach(() => {
			vi.mocked(Date.now).mockRestore();
			vi.useFakeTimers({ now: reset + 1_000 });
			// The first reload waits a random part of 30 s; pin it to 15 s.
			vi.spyOn(Math, 'random').mockReturnValue(0.5);
		});

		afterEach(() => {
			vi.useRealTimers();
		});

		it('spreads the first reload over the seconds after the reset', async () => {
			render(Dashboard, { dashboard: dashboard() });
			await vi.advanceTimersByTimeAsync(13_000);
			expect(invalidate).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(2_000);
			expect(invalidate).toHaveBeenCalledTimes(1);
		});

		it('tries again when the reload brings back the same week, a few times at most', async () => {
			const { rerender } = render(Dashboard, { dashboard: dashboard() });
			await vi.advanceTimersByTimeAsync(15_000);
			expect(invalidate).toHaveBeenCalledTimes(1);
			// The server had not reset yet: the same week comes back.
			await rerender({ dashboard: dashboard() });
			await vi.advanceTimersByTimeAsync(1_000);
			expect(invalidate).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(59_000);
			expect(invalidate).toHaveBeenCalledTimes(2);
			// A reload that changes nothing still leads to the next try.
			await vi.advanceTimersByTimeAsync(60_000);
			expect(invalidate).toHaveBeenCalledTimes(3);
			await vi.advanceTimersByTimeAsync(10 * 60_000);
			expect(invalidate).toHaveBeenCalledTimes(3);
		});

		it('stops promising the new week once the reloads give up', async () => {
			const { container } = render(Dashboard, { dashboard: dashboard() });
			const notes = () => [...container.querySelectorAll('.tile-note')].map(text);
			expect(notes()).toContain('The week has reset. Loading the new week…');
			// Three reloads that bring nothing new (the load fails or the server
			// still has the old week).
			await vi.advanceTimersByTimeAsync(15_000 + 2 * 60_000);
			expect(invalidate).toHaveBeenCalledTimes(3);
			expect(notes()).toContain('The week has reset. Reload the page for the new week.');
			expect(notes()).not.toContain('The week has reset. Loading the new week…');
		});

		it('stops once the new week has arrived', async () => {
			const { rerender, container } = render(Dashboard, { dashboard: dashboard() });
			await vi.advanceTimersByTimeAsync(15_000);
			expect(invalidate).toHaveBeenCalledTimes(1);
			await rerender({
				dashboard: withSummary((summary) => ({
					...summary,
					week: { ...summary.week, nextReset: '2026-12-16T04:00:00.000Z' }
				}))
			});
			await vi.advanceTimersByTimeAsync(10 * 60_000);
			expect(invalidate).toHaveBeenCalledTimes(1);
			const notes = [...container.querySelectorAll('.tile-note')].map(text);
			expect(notes.some((note) => note?.startsWith('Resets in'))).toBe(true);
		});
	});

	it('never reads "0 to go" for a player just under the cutoff', () => {
		render(Dashboard, {
			dashboard: withSummary((summary) => ({
				...summary,
				title: { ...summary.title!, cutoff: 3500, gap: 0.3, inRange: false }
			}))
		});
		expect(screen.getByText('0.3')).toBeInTheDocument();
	});

	it('does not round goal progress up to 100% before the goal is reached', () => {
		render(Dashboard, {
			dashboard: withSummary((summary) => ({
				...summary,
				goal: { target: 3000, start: 2700, progress: 0.9967, achieved: false }
			}))
		});
		expect(screen.getByText('Goal 3,000: 99% of the way')).toBeInTheDocument();
	});

	it('warns a player in range when the cutoff is heading past them', () => {
		const { container } = render(Dashboard, {
			dashboard: withSummary((summary) => ({
				...summary,
				title: { ...summary.title!, gap: 0, inRange: true, projectedGap: 5, projected: 4140 }
			}))
		});
		const notes = [...container.querySelectorAll('.tile-note')].map(text);
		expect(notes).toContain(
			'Above the cutoff of 4,133.6. The cutoff is heading for about 4,140 by 4 Jan. Keep pushing to stay in range.'
		);
	});

	it('tells a player safely in range to stay there', () => {
		const { container } = render(Dashboard, {
			dashboard: withSummary((summary) => ({
				...summary,
				title: { ...summary.title!, gap: 0, inRange: true, projectedGap: 0, projected: 4140 }
			}))
		});
		const notes = [...container.querySelectorAll('.tile-note')].map(text);
		expect(notes).toContain('Above the cutoff of 4,133.6. Stay there until the season ends.');
	});

	it("counts the team members the API couldn't load", async () => {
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
					missing: ['eu:draenor:velen']
				})
			)
		);
		render(Dashboard, {
			dashboard: dashboard({
				team: {
					code: 'ABCDEF',
					name: 'Tuesday group',
					members: ['eu:tarren-mill:thrall', 'eu:draenor:velen'],
					level: 12,
					path: '/t/ABCDEF'
				}
			})
		});
		await waitFor(() =>
			expect(screen.getByText(/score across 1 of 2 characters/)).toBeInTheDocument()
		);
		expect(screen.getByText("1 character couldn't be loaded.")).toBeInTheDocument();
	});

	it.each([
		['only in failed', { missing: [], failed: ['eu:some-realm:madeupname'] }],
		[
			'in both missing and failed',
			{ missing: ['eu:some-realm:madeupname'], failed: ['eu:some-realm:madeupname'] }
		]
	])('counts a member whose lookup failed once (%s)', async (_label, lists) => {
		vi.mocked(fetch).mockResolvedValue(
			new Response(
				JSON.stringify({
					members: [
						{
							region: 'eu',
							realm: 'tarren-mill',
							name: 'Testerella',
							className: 'Shaman',
							score: 2533,
							runs: []
						}
					],
					...lists
				})
			)
		);
		render(Dashboard, {
			dashboard: dashboard({
				team: {
					code: 'ABCDEF',
					name: 'Tuesday group',
					members: ['eu:tarren-mill:testerella', 'eu:some-realm:madeupname'],
					level: 12,
					path: '/t/ABCDEF'
				}
			})
		});
		await waitFor(() =>
			expect(screen.getByText(/score across 1 of 2 characters/)).toBeInTheDocument()
		);
		expect(screen.getByText("1 character couldn't be loaded.")).toBeInTheDocument();
	});
});
