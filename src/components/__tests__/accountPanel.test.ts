import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { forgetAccount } from '$lib/account/accountStore.svelte';
import type { AccountSummary } from '$lib/account/types';
import AccountPanel from '../layout/accountPanel.svelte';

vi.mock('@auth/sveltekit/client', () => ({ signOut: vi.fn() }));

function summary(overrides: Partial<AccountSummary> = {}): AccountSummary {
	return {
		characters: [],
		teams: [],
		guilds: [],
		discordLinked: false,
		profile: null,
		...overrides
	};
}

/** Answers /api/account with `account`, and the roster refresh with `rosterStatus`. */
function serve(account: AccountSummary, rosterStatus = 200) {
	vi.mocked(fetch).mockImplementation(async (input) => {
		const url = String(input);
		if (url.startsWith('/api/my-wow-characters')) {
			return new Response('{}', { status: rosterStatus });
		}
		return new Response(JSON.stringify(account));
	});
}

describe('AccountPanel', () => {
	afterEach(() => {
		forgetAccount();
		vi.mocked(fetch).mockReset();
	});

	it('writes "Level" for characters without a score', async () => {
		serve(
			summary({
				characters: [
					{
						name: 'Quillfeather',
						region: 'eu',
						realm: 'silvermoon',
						realmName: 'Silvermoon',
						className: 'Hunter',
						level: 80,
						score: null,
						href: '/character/eu/silvermoon/quillfeather'
					}
				]
			})
		);
		render(AccountPanel, { battletag: 'Tester#1234', supporter: false });
		expect(await screen.findByText('Level 80')).toBeInTheDocument();
		expect(screen.queryByText(/^Lv /)).toBeNull();
	});

	it('says so when loading the roster from Battle.net fails', async () => {
		serve(summary(), 502);
		render(AccountPanel, { battletag: 'Tester#1234', supporter: false });
		const button = await screen.findByRole('button', { name: 'Load from Battle.net' });
		await fireEvent.click(button);
		expect(await screen.findByRole('alert')).toHaveTextContent("Battle.net didn't answer");
	});

	it('clears the message when a retry works', async () => {
		serve(summary(), 502);
		render(AccountPanel, { battletag: 'Tester#1234', supporter: false });
		await fireEvent.click(await screen.findByRole('button', { name: 'Load from Battle.net' }));
		await screen.findByRole('alert');
		serve(summary(), 200);
		await fireEvent.click(screen.getByRole('button', { name: 'Load from Battle.net' }));
		await vi.waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
	});
});
