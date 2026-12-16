import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { signIn } from '@auth/sveltekit/client';
import { track } from '$lib/analytics/client';
import type { WeekSummary } from '$lib/server/weekSummary';

vi.mock('@auth/sveltekit/client', () => ({ signIn: vi.fn(async () => undefined) }));
vi.mock('$lib/analytics/client', () => ({ track: vi.fn() }));
vi.mock('../../../components/week/resetCountdowns.svelte', async () => ({
	default: (await import('../../../components/__tests__/stubs/emptyStub.svelte')).default
}));
vi.mock('../../../components/week/titleCutoffChart.svelte', async () => ({
	default: (await import('../../../components/__tests__/stubs/emptyStub.svelte')).default
}));

import Page from '../+page.svelte';

// Made-up players on a made-up week.
const summary: WeekSummary = {
	region: 'eu',
	weekStart: '2026-12-16T04:00:00Z',
	resets: [],
	affixes: null,
	title: {
		cutoffs: {
			region: 'eu',
			updatedAt: '2026-12-15T10:00:00Z',
			population: 100000,
			title: { score: 3500, players: 100 },
			top1: null,
			history: [],
			milestones: []
		},
		trend: {
			current: 3500,
			thisWeek: null,
			perWeek: null,
			projected: null,
			projectedAt: '2027-01-20T00:00:00Z',
			toSeasonEnd: false
		}
	},
	topRuns: [
		{
			id: 1,
			dungeon: 'Test Dungeon',
			shortName: 'TD',
			level: 20,
			upgrades: 2,
			durationMs: 1_500_000,
			timerMs: 1_800_000,
			completedAt: '2026-12-15T20:00:00Z',
			members: [
				{
					displayName: 'Testwizard',
					className: 'Mage',
					specName: 'Frost',
					role: 'dps',
					realmName: 'Testrealm',
					href: '/character/eu/testrealm/testwizard'
				},
				{
					displayName: 'Nospecname',
					className: null,
					specName: null,
					role: null,
					realmName: 'Testrealm',
					href: '/character/eu/testrealm/nospecname'
				},
				{
					displayName: 'Classonly',
					className: 'Priest',
					specName: null,
					role: null,
					realmName: 'Testrealm',
					href: '/character/eu/testrealm/classonly'
				}
			]
		}
	]
};

function renderWeek() {
	type Props = Parameters<typeof render<typeof Page>>[1];
	return render(Page, { props: { data: { summary } } } as Props);
}

describe('/week page', () => {
	it('writes dates day first', () => {
		renderWeek();
		expect(screen.getByText(/since the reset on Wed 16 Dec\./)).toBeInTheDocument();
		expect(screen.getByText('Tue 15 Dec')).toBeInTheDocument();
	});

	it('spells out the upgrade count for screen readers, not only in a tooltip', () => {
		renderWeek();
		const chest = document.querySelector('.chest') as HTMLElement;
		expect(chest).toHaveAttribute('title', 'Timed with 2 upgrades');
		expect(chest.textContent).toBe('+2 upgrades');
		expect(chest.querySelector('.sr-only')?.textContent).toBe(' upgrades');
	});

	it('leaves missing spec and class out of the member tooltip', () => {
		renderWeek();
		const title = (name: string) => screen.getByRole('link', { name }).getAttribute('title');
		expect(title('Testwizard')).toBe('Frost Mage, Testrealm');
		expect(title('Nospecname')).toBe('Testrealm');
		expect(title('Classonly')).toBe('Priest, Testrealm');
	});

	it('counts sign-in clicks from the title section', async () => {
		renderWeek();
		await fireEvent.click(screen.getByRole('button', { name: 'Sign in with Battle.net' }));
		expect(track).toHaveBeenCalledWith('sign_in_click', 'week');
		expect(signIn).toHaveBeenCalledWith('battlenet');
	});
});
