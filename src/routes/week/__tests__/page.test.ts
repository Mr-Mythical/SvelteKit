import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { signIn } from '@auth/sveltekit/client';
import { track } from '$lib/analytics/client';
import { page } from '$app/state';
import type { AccountSummary } from '$lib/account/types';
import type { WeekSummary } from '$lib/server/weekSummary';

const store = vi.hoisted(() => ({
	account: { summary: null as AccountSummary | null },
	loadAccount: vi.fn(async () => undefined)
}));

vi.mock('@auth/sveltekit/client', () => ({ signIn: vi.fn(async () => undefined) }));
vi.mock('$lib/analytics/client', () => ({ track: vi.fn() }));
vi.mock('$lib/account/accountStore.svelte', () => store);
vi.mock('../../../components/week/resetCountdowns.svelte', async () => ({
	default: (await import('../../../components/__tests__/stubs/emptyStub.svelte')).default
}));
// A stub that renders a canvas, so a test can see whether the chart is there.
vi.mock('../../../components/week/titleCutoffChart.svelte', async () => ({
	default: (await import('../../../components/__tests__/stubs/chartStub.svelte')).default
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

function renderWeek(data: WeekSummary = summary) {
	type Props = Parameters<typeof render<typeof Page>>[1];
	return render(Page, { props: { data: { summary: data } } } as Props);
}

/** The made-up week with a projected cutoff. */
function withProjection(projected: number): WeekSummary {
	const title = summary.title!;
	return { ...summary, title: { ...title, trend: { ...title.trend, projected } } };
}

const pageData = page.data as Record<string, unknown>;

afterEach(() => {
	delete pageData.session;
	store.account.summary = null;
});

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

	it('leaves the chart out when there is no history and no projection', () => {
		renderWeek();
		expect(screen.queryByTestId('chart')).toBeNull();
	});

	it('draws the chart when there is a projection', () => {
		renderWeek(withProjection(3600));
		expect(screen.getByTestId('chart')).toBeInTheDocument();
	});

	it('never rounds a projected gap down to nothing', () => {
		pageData.session = { user: { name: 'Testplayer' } };
		store.account.summary = {
			characters: [
				{
					name: 'Testwizard',
					region: 'eu',
					realm: 'testrealm',
					realmName: 'Testrealm',
					className: 'Mage',
					level: 90,
					score: 3499.95,
					href: '/character/eu/testrealm/testwizard'
				}
			],
			teams: [],
			guilds: [],
			discordLinked: false,
			profile: null
		};
		// 0.4 short of the projection: rounded to the nearest whole it would say 0.
		renderWeek(withProjection(3500.3));
		expect(screen.getByText(/0\.1 to go, about 1 by the projection/)).toBeInTheDocument();
	});
});
