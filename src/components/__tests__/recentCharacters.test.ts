import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/svelte';
import { writable } from 'svelte/store';
import { page } from '$app/state';
import { toast } from 'svelte-sonner';

const recents = writable<unknown[]>([]);
const recentsSource = writable<'api' | 'local-storage' | null>('api');
type RosterState = {
	characters: unknown[];
	hasScope: boolean;
	hasAccount: boolean;
	loaded: boolean;
	needsReauth?: boolean;
	error?: boolean;
};
const roster = writable<RosterState>({
	characters: [] as unknown[],
	hasScope: true,
	hasAccount: true,
	loaded: true
});
const refresh = vi.fn(async () => {});

vi.mock('$lib/stores/recentCharacters', () => ({
	recentCharacters: {
		subscribe: (fn: (value: unknown[]) => void) => recents.subscribe(fn),
		loading: writable(false),
		source: { subscribe: (fn: (value: unknown) => void) => recentsSource.subscribe(fn) },
		init: vi.fn(async () => {})
	}
}));
// The real RosterRefreshError is kept so the component's instanceof check sees it.
vi.mock('$lib/data/myWowCharacters', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/data/myWowCharacters')>()),
	myWowCharacters: {
		subscribe: (fn: (value: unknown) => void) => roster.subscribe(fn),
		loading: writable(false),
		init: vi.fn(async () => {}),
		refresh: () => refresh()
	}
}));
vi.mock('svelte-sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
vi.mock('$lib/analytics/client', () => ({ track: vi.fn() }));
vi.mock('@auth/sveltekit/client', () => ({ signIn: vi.fn(async () => {}) }));

import RecentCharacters from '../calculator/recentCharacters.svelte';
import { RosterRefreshError } from '$lib/data/myWowCharacters';

const pageMock = page as unknown as { data: Record<string, unknown> };

function bnet(name: string, level: number) {
	return {
		characterName: name,
		realm: 'test-realm',
		realmName: 'Test Realm',
		region: 'eu',
		level,
		className: 'Priest',
		raceName: null,
		faction: null,
		score: null
	};
}

function recent(name: string) {
	return { characterName: name, realm: 'test-realm', region: 'eu', className: 'Mage' };
}

describe('RecentCharacters', () => {
	beforeEach(() => {
		pageMock.data = { session: { user: { id: 'user-1' } } };
		recents.set([]);
		recentsSource.set('api');
		vi.mocked(toast.error).mockClear();
		vi.mocked(toast.success).mockClear();
		roster.set({ characters: [], hasScope: true, hasAccount: true, loaded: true });
		refresh.mockReset();
		refresh.mockImplementation(async () => {});
	});

	afterEach(() => {
		cleanup();
		pageMock.data = {};
	});

	it('shows the refresh error instead of claiming success', async () => {
		const failure = new RosterRefreshError('Battle.net did not answer. Showing your saved roster.');
		refresh.mockImplementation(async () => {
			throw failure;
		});
		render(RecentCharacters, { props: { loadCharacter: vi.fn() } });
		await fireEvent.click(screen.getByRole('button', { name: 'Sync from Battle.net' }));

		await waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith(
				'Battle.net did not answer. Showing your saved roster.'
			)
		);
		expect(toast.success).not.toHaveBeenCalled();
	});

	it('counts recents that moved to the Battle.net list', async () => {
		recents.set([recent('Alphatest'), recent('Betatest')]);
		refresh.mockImplementation(async () => {
			roster.set({
				characters: [bnet('Alphatest', 90)],
				hasScope: true,
				hasAccount: true,
				loaded: true
			});
		});
		render(RecentCharacters, { props: { loadCharacter: vi.fn() } });
		await fireEvent.click(screen.getByRole('button', { name: 'Sync from Battle.net' }));

		await waitFor(() =>
			expect(toast.success).toHaveBeenCalledWith(
				'Battle.net roster refreshed. 1 recent character moved to Battle.net characters.'
			)
		);
	});

	it('hides a recent that matches any Battle.net character, whatever its level', () => {
		recents.set([recent('Alphatest'), recent('Lowtest'), recent('Othertest')]);
		roster.set({
			characters: [bnet('Alphatest', 90), bnet('Lowtest', 20)],
			hasScope: true,
			hasAccount: true,
			loaded: true
		});
		render(RecentCharacters, { props: { loadCharacter: vi.fn() } });

		expect(screen.getAllByText('Alphatest')).toHaveLength(1);
		expect(screen.queryByText('Lowtest')).not.toBeInTheDocument();
		expect(screen.getByText('Othertest')).toBeInTheDocument();
	});

	it('uses readable text colours and the outline button background', () => {
		recents.set([recent('Othertest')]);
		render(RecentCharacters, { props: { loadCharacter: vi.fn() } });

		const button = screen.getByRole('button', { name: /Othertest/ });
		expect(button.className).not.toContain('bg-neutral-500');
		expect(button.querySelector('.text-muted')).toBeNull();
		expect(button.querySelector('.text-muted-foreground')).not.toBeNull();
	});

	it('says the roster failed to load instead of hiding the Battle.net section', () => {
		roster.set({ characters: [], hasScope: false, hasAccount: false, loaded: true, error: true });
		render(RecentCharacters, { props: { loadCharacter: vi.fn() } });

		expect(screen.getByRole('alert')).toHaveTextContent(
			'Could not load your Battle.net characters'
		);
		expect(screen.getByRole('button', { name: 'Sync from Battle.net' })).toBeInTheDocument();
	});

	it('asks for a new sign-in when the sign-in has expired', () => {
		roster.set({
			characters: [],
			hasScope: true,
			hasAccount: false,
			loaded: true,
			needsReauth: true
		});
		render(RecentCharacters, { props: { loadCharacter: vi.fn() } });

		expect(
			screen.getByText(
				'Your Battle.net sign-in has expired. Sign in again to load your characters.'
			)
		).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Sign in with Battle.net' })).toBeInTheDocument();
	});

	it('asks to re-link with the WoW scope, not that the sign-in expired, when the scope is missing', () => {
		roster.set({
			characters: [],
			hasScope: false,
			hasAccount: true,
			loaded: true,
			needsReauth: true
		});
		render(RecentCharacters, { props: { loadCharacter: vi.fn() } });

		expect(screen.getByText(/Re-link Battle.net with the WoW profile scope/)).toBeInTheDocument();
		expect(screen.queryByText(/expired/)).toBeNull();
		expect(screen.getByRole('button', { name: 'Re-link Battle.net' })).toBeInTheDocument();
	});

	it('shows the generic toast for an unexpected refresh failure', async () => {
		refresh.mockImplementation(async () => {
			throw new Error('boom');
		});
		render(RecentCharacters, { props: { loadCharacter: vi.fn() } });
		await fireEvent.click(screen.getByRole('button', { name: 'Sync from Battle.net' }));

		await waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith('Failed to refresh Battle.net roster.')
		);
	});

	it('flags recents read from the offline copy', () => {
		recents.set([recent('Othertest')]);
		recentsSource.set('local-storage');
		render(RecentCharacters, { props: { loadCharacter: vi.fn() } });

		expect(screen.getByRole('heading', { name: /Recent imports/ })).toHaveTextContent(
			'(offline copy)'
		);
	});

	it('does not flag recents the API answered with', () => {
		recents.set([recent('Othertest')]);
		render(RecentCharacters, { props: { loadCharacter: vi.fn() } });

		expect(screen.queryByText('(offline copy)')).toBeNull();
	});

	it('labels a realm from its region list', () => {
		recents.set([{ ...recent('Othertest'), region: 'eu', realm: 'silvermoon' }]);
		render(RecentCharacters, { props: { loadCharacter: vi.fn() } });

		expect(screen.getByRole('button', { name: /Othertest/ })).toHaveTextContent('Silvermoon');
	});
});
