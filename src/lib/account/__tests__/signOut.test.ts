import { afterEach, describe, expect, it, vi } from 'vitest';
import { signOut } from '@auth/sveltekit/client';
import { account } from '../accountStore.svelte';
import { signOutAndForget } from '../signOut';
import { recentCharacters } from '$lib/stores/recentCharacters';
import { recentReports } from '$lib/stores/recentReports';

vi.mock('@auth/sveltekit/client', () => ({ signOut: vi.fn() }));

afterEach(() => {
	vi.restoreAllMocks();
	vi.mocked(signOut).mockReset();
});

describe('signOutAndForget', () => {
	it('drops the account and both offline recent lists before signing out', async () => {
		const order: string[] = [];
		vi.spyOn(recentCharacters, 'clear').mockImplementation(() => order.push('characters'));
		vi.spyOn(recentReports, 'clear').mockImplementation(() => order.push('reports'));
		vi.mocked(signOut).mockImplementation(async () => {
			order.push('signOut');
			return { url: '/' };
		});

		await signOutAndForget({ redirectTo: '/' });

		expect(order).toEqual(['characters', 'reports', 'signOut']);
		expect(signOut).toHaveBeenCalledWith({ redirectTo: '/' });
		expect(account.summary).toBeNull();
		expect(account.status).toBe('idle');
	});

	it('removes the offline copies from localStorage', async () => {
		const removed = vi.spyOn(Storage.prototype, 'removeItem');
		await signOutAndForget();
		// One key for each recent list.
		expect(removed).toHaveBeenCalledTimes(2);
	});
});
