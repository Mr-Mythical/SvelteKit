import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/svelte';
import { writable } from 'svelte/store';
import { page } from '$app/state';
import type { TeamMember } from '$lib/calculations/teamPlan';

const roster = writable({
	characters: [
		{
			characterName: 'alphatest',
			realm: 'test-realm',
			realmName: 'Test Realm',
			region: 'us',
			level: 90,
			className: null
		},
		{
			characterName: 'betatest',
			realm: 'test-realm',
			realmName: 'Test Realm',
			region: 'us',
			level: 90,
			className: null
		}
	],
	hasScope: true,
	hasAccount: true,
	stale: false,
	loaded: true
});

vi.mock('$lib/data/myWowCharacters', () => ({
	myWowCharacters: { subscribe: (fn: (v: unknown) => void) => roster.subscribe(fn), init: vi.fn() }
}));
vi.mock('svelte-sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
vi.mock('$lib/analytics/client', () => ({ track: vi.fn() }));
vi.mock('$lib/clientLog', () => ({ logClientError: vi.fn() }));

import TeamPlanner from '../calculator/teamPlanner.svelte';

const A = 'us:test-realm:alphatest';
const B = 'us:test-realm:betatest';

function member(name: string): TeamMember {
	return { region: 'us', realm: 'test-realm', name, className: null, score: 1000, runs: [] };
}

function requestedKeys(call: unknown[]): string[] {
	const url = new URL(String(call[0]), 'http://localhost');
	return url.searchParams.getAll('m');
}

/** A fetch whose answers the test releases one by one. */
function deferredFetch() {
	const pending: { keys: string[]; resolve: (r: Response) => void }[] = [];
	const fn = vi.fn((input: unknown) => {
		const keys = requestedKeys([input]);
		return new Promise<Response>((resolve) => pending.push({ keys, resolve }));
	});
	function answer(
		index: number,
		body: { members: TeamMember[]; missing: string[]; failed?: string[] },
		ok = true
	) {
		pending[index].resolve(
			new Response(JSON.stringify(body), { status: ok ? 200 : 500 }) as Response
		);
	}
	return { fn, pending, answer };
}

describe('TeamPlanner', () => {
	const pageMock = page as unknown as { url: URL; data: Record<string, unknown> };

	beforeEach(() => {
		pageMock.url = new URL('http://localhost/team');
		pageMock.data = { session: { user: { id: 'user-1' } } };
	});

	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
		pageMock.data = {};
	});

	it('names each roster chip with its realm and what it does', () => {
		vi.stubGlobal('fetch', vi.fn());
		render(TeamPlanner, { props: { standalone: true } });
		expect(
			screen.getByRole('button', { name: 'Add Alphatest (Test Realm, US) to the team' })
		).toBeInTheDocument();
	});

	it('has an h2 in standalone mode so the outline does not jump from h1 to h3', () => {
		vi.stubGlobal('fetch', vi.fn());
		render(TeamPlanner, { props: { standalone: true } });
		expect(screen.getByRole('heading', { level: 2, name: 'Team planner' })).toBeInTheDocument();
	});

	it('looks up only the added character and merges answers that arrive out of order', async () => {
		const f = deferredFetch();
		vi.stubGlobal('fetch', f.fn);
		render(TeamPlanner, { props: { standalone: true } });

		await fireEvent.click(screen.getByRole('button', { name: /Add Alphatest/ }));
		await fireEvent.click(screen.getByRole('button', { name: /Add Betatest/ }));
		expect(f.pending.map((p) => p.keys)).toEqual([[A], [B]]);

		// The newer request answers first, the older one last.
		f.answer(1, { members: [member('betatest')], missing: [] });
		f.answer(0, { members: [member('alphatest')], missing: [] });

		await waitFor(() => {
			expect(screen.getByRole('link', { name: 'Alphatest' })).toBeInTheDocument();
			expect(screen.getByRole('link', { name: 'Betatest' })).toBeInTheDocument();
		});
		expect(screen.queryByText('loading…')).not.toBeInTheDocument();
		// Columns stay in the order the characters were added, not the order answered.
		const names = screen
			.getAllByRole('link')
			.map((link) => link.textContent?.trim())
			.filter((name) => name === 'Alphatest' || name === 'Betatest');
		expect(names).toEqual(['Alphatest', 'Betatest']);
	});

	it('marks a member whose lookup failed and lets the player retry', async () => {
		const f = deferredFetch();
		vi.stubGlobal('fetch', f.fn);
		render(TeamPlanner, { props: { standalone: true } });

		await fireEvent.click(screen.getByRole('button', { name: /Add Alphatest/ }));
		f.answer(0, { members: [], missing: [] }, false);
		await screen.findByText('could not load');

		await fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
		expect(f.pending[1].keys).toEqual([A]);
		f.answer(1, { members: [member('alphatest')], missing: [] });
		await screen.findByRole('link', { name: 'Alphatest' });
		expect(screen.queryByText('could not load')).not.toBeInTheDocument();
	});

	it('offers a retry for a lookup the server says failed, not "not found"', async () => {
		const f = deferredFetch();
		vi.stubGlobal('fetch', f.fn);
		render(TeamPlanner, { props: { standalone: true } });

		await fireEvent.click(screen.getByRole('button', { name: /Add Alphatest/ }));
		await fireEvent.click(screen.getByRole('button', { name: /Add Betatest/ }));
		// The server lists a failed key in `missing` too, for older readers.
		f.answer(0, { members: [], missing: [A], failed: [A] });
		f.answer(1, { members: [], missing: [B], failed: [] });

		await screen.findByText('could not load');
		expect(screen.getAllByText('not found')).toHaveLength(1);
		expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);

		await fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
		expect(f.pending[2].keys).toEqual([A]);
		f.answer(2, { members: [member('alphatest')], missing: [], failed: [] });
		await screen.findByRole('link', { name: 'Alphatest' });
		expect(screen.queryByText('could not load')).not.toBeInTheDocument();
	});

	it('moves a key that failed before and is now not found to "not found"', async () => {
		const f = deferredFetch();
		vi.stubGlobal('fetch', f.fn);
		render(TeamPlanner, { props: { standalone: true } });

		await fireEvent.click(screen.getByRole('button', { name: /Add Alphatest/ }));
		f.answer(0, { members: [], missing: [A], failed: [A] });
		await screen.findByText('could not load');

		await fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
		// An answer cached before `failed` existed has no such field.
		f.answer(1, { members: [], missing: [A] });
		await screen.findByText('not found');
		expect(screen.queryByText('could not load')).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
	});
});
