import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { page } from '$app/state';

// The calculator and the goal tracker are real: the page is what joins them.
vi.mock('../../../components/calculator/scoreExplanation.svelte', () => import('./Stub.svelte'));
vi.mock('../../../components/calculator/apiForm.svelte', () => import('./Stub.svelte'));
vi.mock('../../../components/calculator/teamPlanner.svelte', () => import('./Stub.svelte'));
vi.mock('../../../components/calculator/recentCharacters.svelte', () => import('./Stub.svelte'));
vi.mock('../../../components/layout/footer.svelte', () => import('./Stub.svelte'));
vi.mock('$lib/analytics/client', () => ({ track: vi.fn() }));
vi.mock('$lib/clientLog', () => ({ logClientError: vi.fn() }));
vi.mock('$lib/stores/recentCharacters', () => ({
	recentCharacters: { add: vi.fn(async () => ({ status: 'added' })) }
}));
vi.mock('$lib/data/myWowCharacters', async () => {
	const { writable } = await import('svelte/store');
	const roster = writable({ characters: [], loaded: true });
	return { myWowCharacters: { subscribe: roster.subscribe, init: vi.fn() } };
});
vi.mock('$lib/data/characterData', async (original) => {
	const { Dungeons, dungeons } = await import('$lib/types/dungeons');
	const runs = new Dungeons().runs.map((run, i) => ({
		...run,
		dungeon: dungeons[i].value,
		mythic_level: 10,
		num_keystone_upgrades: 1,
		score: 310
	}));
	return {
		...(await original<typeof import('$lib/data/characterData')>()),
		fetchRuns: vi.fn(async () => ({ kind: 'ok', runs })),
		fetchWowSummary: vi.fn(async () => ({
			kind: 'ok',
			summary: {
				name: 'Testchar',
				race: { name: 'Gnome' },
				character_class: { name: 'Mage' },
				realm: { name: 'Test Realm' }
			}
		}))
	};
});

import Page from '../+page.svelte';
import { track } from '$lib/analytics/client';

const pageMock = page as unknown as { url: URL; data: Record<string, unknown> };

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	pageMock.url = new URL('http://localhost/');
	pageMock.data = {};
});

it('saves the goal offered after an import, and shows it in the tracker and the calculator', async () => {
	const posted: unknown[] = [];
	const saved = {
		id: 1,
		characterName: 'testchar',
		realm: 'test-realm',
		region: 'us',
		className: 'Mage',
		targetScore: 2500,
		startScore: 2480,
		currentScore: 2480,
		history: [],
		week: null
	};
	vi.stubGlobal(
		'fetch',
		vi.fn(async (_url: unknown, init?: RequestInit) => {
			if (init?.method !== 'POST') return new Response(JSON.stringify({ goals: [] }));
			posted.push(JSON.parse(String(init.body)));
			return new Response(JSON.stringify({ goals: [saved] }));
		})
	);
	pageMock.data = { session: { user: { id: 'user-1' } } };
	pageMock.url = new URL(
		'http://localhost/rating-calculator?char=testchar&region=us&realm=test-realm'
	);
	render(Page, { props: { data: { form: {}, goals: [], seoScore: null } as never } });

	await fireEvent.click(await screen.findByRole('button', { name: 'Track 2500 as my goal' }));

	expect(await screen.findByText('20 to go')).toBeInTheDocument();
	expect(screen.getByText(/Tracking a goal of/)).toHaveTextContent('2500');
	expect(screen.queryByRole('button', { name: /as my goal/ })).not.toBeInTheDocument();
	expect(posted).toEqual([
		{
			characterName: 'testchar',
			realm: 'test-realm',
			region: 'us',
			className: 'Mage',
			targetScore: 2500
		}
	]);
	expect(track).toHaveBeenCalledWith('goal_saved', 'after_import');
});
