import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/svelte';
import { writable } from 'svelte/store';
import { page } from '$app/state';
import { toast } from 'svelte-sonner';

class RosterRefreshError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'RosterRefreshError';
	}
}

const roster = writable({
	characters: [] as unknown[],
	hasScope: true,
	hasAccount: true,
	needsReauth: false,
	stale: false,
	loaded: true,
	error: false
});
const refresh = vi.fn(async () => {});

vi.mock('$lib/data/myWowCharacters', () => ({
	myWowCharacters: {
		subscribe: (fn: (value: unknown) => void) => roster.subscribe(fn),
		loading: writable(false),
		init: vi.fn(async () => {}),
		refresh: () => refresh()
	}
}));
vi.mock('svelte-sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@auth/sveltekit/client', () => ({ signIn: vi.fn(async () => {}) }));
vi.mock('$lib/clientLog', () => ({ logClientError: vi.fn() }));

import BnetCharacterPicker from '../gearing/bnetCharacterPicker.svelte';

const pageMock = page as unknown as { data: Record<string, unknown> };

function character(name: string, level = 90) {
	return {
		characterName: name,
		realm: 'test-realm',
		realmName: 'Test Realm',
		region: 'eu',
		level,
		className: 'Mage',
		raceName: null,
		faction: null
	};
}

function setRoster(patch: Record<string, unknown>) {
	roster.set({
		characters: [],
		hasScope: true,
		hasAccount: true,
		needsReauth: false,
		stale: false,
		loaded: true,
		error: false,
		...patch
	});
}

describe('BnetCharacterPicker', () => {
	beforeEach(() => {
		pageMock.data = { session: { user: { id: 'user-1' } } };
		refresh.mockReset();
		refresh.mockResolvedValue(undefined);
		vi.mocked(toast.error).mockClear();
		vi.mocked(toast.success).mockClear();
		setRoster({});
	});

	afterEach(() => {
		cleanup();
	});

	it('shows each character with its level written out', () => {
		setRoster({ characters: [character('Testchar')] });
		render(BnetCharacterPicker, { loadCharacter: vi.fn() });
		expect(screen.getByText(/Mage · Level 90 · Test Realm/)).toBeInTheDocument();
	});

	it('hands the picked character to the page', async () => {
		setRoster({ characters: [character('Testchar')] });
		const loadCharacter = vi.fn();
		render(BnetCharacterPicker, { loadCharacter });
		await fireEvent.click(screen.getByRole('button', { name: /Testchar/ }));
		expect(loadCharacter).toHaveBeenCalledWith({
			characterName: 'Testchar',
			realm: 'test-realm',
			region: 'eu'
		});
	});

	it('says the roster failed to load, not that no account is linked', () => {
		setRoster({ hasAccount: false, error: true });
		render(BnetCharacterPicker, { loadCharacter: vi.fn() });
		expect(screen.getByText('Could not load your roster. Try again.')).toBeInTheDocument();
		expect(screen.queryByText(/No Battle.net account is linked/)).toBeNull();
		expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
	});

	it('still says no account is linked when the load worked', () => {
		setRoster({ hasAccount: false });
		render(BnetCharacterPicker, { loadCharacter: vi.fn() });
		expect(screen.getByText(/No Battle.net account is linked/)).toHaveTextContent(
			'use Load manually'
		);
	});

	it('shows an error toast when the refresh fails', async () => {
		refresh.mockRejectedValue(new RosterRefreshError('Could not load your characters. Try again.'));
		render(BnetCharacterPicker, { loadCharacter: vi.fn() });
		await fireEvent.click(screen.getByRole('button', { name: 'Refresh roster' }));
		await waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith('Could not load your characters. Try again.')
		);
		expect(toast.success).not.toHaveBeenCalled();
	});

	it('shows the success toast only when the refresh worked', async () => {
		render(BnetCharacterPicker, { loadCharacter: vi.fn() });
		await fireEvent.click(screen.getByRole('button', { name: 'Refresh roster' }));
		await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Battle.net roster refreshed.'));
		expect(toast.error).not.toHaveBeenCalled();
	});
});
