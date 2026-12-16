import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/svelte';
import { writable } from 'svelte/store';
import { page } from '$app/state';
import { toast } from 'svelte-sonner';

const recents = writable<unknown[]>([]);
const roster = writable({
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
		init: vi.fn(async () => {})
	}
}));
vi.mock('$lib/data/myWowCharacters', () => ({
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

import RecentCharacters from '../raid/recentCharacters.svelte';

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
		roster.set({ characters: [], hasScope: true, hasAccount: true, loaded: true });
		refresh.mockReset();
		refresh.mockImplementation(async () => {});
	});

	afterEach(() => {
		cleanup();
		pageMock.data = {};
	});

	it('shows the refresh error instead of claiming success', async () => {
		const failure = new Error('Battle.net did not answer. Showing your saved roster.');
		failure.name = 'RosterRefreshError';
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
});
