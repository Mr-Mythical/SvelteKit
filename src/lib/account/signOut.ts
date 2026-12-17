import { signOut } from '@auth/sveltekit/client';
import { forgetAccount } from './accountStore.svelte';
import { recentCharacters } from '$lib/stores/recentCharacters';
import { recentReports } from '$lib/stores/recentReports';

/**
 * Signs the visitor out and drops what the browser holds of their account:
 * the account data in memory, and the recent characters and reports, whose
 * offline copy in localStorage would otherwise be shown to the next person on
 * a shared computer while the API is down. Every sign-out button goes through
 * here so none of them leaves that copy behind.
 */
export async function signOutAndForget(options?: Parameters<typeof signOut>[0]): Promise<void> {
	forgetAccount();
	recentCharacters.clear();
	recentReports.clear();
	await signOut(options);
}
