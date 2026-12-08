import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { invalidate } from '$app/navigation';
import type { AccountSummary } from '$lib/account/types';
import Page from '../+page.svelte';

vi.mock('@auth/sveltekit/client', () => ({ signIn: vi.fn(), signOut: vi.fn() }));

function account(profile: AccountSummary['profile']): AccountSummary {
	return { characters: [], teams: [], guilds: [], discordLinked: false, profile };
}

function pageData(profile: AccountSummary['profile'], signedIn = true) {
	return {
		session: signedIn ? { user: { id: 'u1', name: 'Thrall#1234' }, expires: '2027-01-01' } : null,
		supporter: false,
		scoreTiers: null,
		account: signedIn ? account(profile) : null,
		loadFailed: false,
		discordInstallUrl: null
	};
}

// The page's own data type comes from its loaders; the tests pass the part it reads.
const show = (data: ReturnType<typeof pageData>) =>
	render(Page, { props: { data: data as never } });

const section = () =>
	screen.getByRole('heading', { name: 'Public profile' }).closest('section') as HTMLElement;

beforeEach(() => {
	vi.spyOn(globalThis, 'fetch');
});

afterEach(() => {
	document.head.innerHTML = '';
	vi.restoreAllMocks();
	vi.mocked(invalidate).mockClear();
});

describe('the account page, public profile', () => {
	it('says a private profile is private and makes it public', async () => {
		vi.mocked(fetch).mockImplementation(async () =>
			Response.json({ path: '/profile/Thrall-1234', public: true })
		);
		show(pageData({ path: '/profile/Thrall-1234', public: false }));

		expect(
			within(section()).getByText(
				/Your profile is private: only you can open it, and guild pages don't list you\./
			)
		).toBeInTheDocument();
		expect(within(section()).getByRole('link', { name: 'Preview it' })).toHaveAttribute(
			'href',
			'/profile/Thrall-1234'
		);
		expect(within(section()).queryByRole('button', { name: 'Copy link' })).toBeNull();

		await fireEvent.click(screen.getByRole('button', { name: 'Make my profile public' }));

		expect(fetch).toHaveBeenCalledWith(
			'/api/account/profile',
			expect.objectContaining({ method: 'POST', body: JSON.stringify({ public: true }) })
		);
		await waitFor(() => expect(invalidate).toHaveBeenCalledWith('app:account'));
	});

	it('links a public profile, copies its address and makes it private', async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		vi.mocked(fetch).mockImplementation(async () =>
			Response.json({ path: '/profile/Thrall-1234', public: false })
		);
		show(pageData({ path: '/profile/Thrall-1234', public: true }));

		expect(
			within(section()).getByText(
				/Your profile is public\. Anyone with the link sees your BattleTag.*Make it private and only you can open it\./s
			)
		).toBeInTheDocument();
		expect(within(section()).getByRole('link', { name: 'Open it' })).toHaveAttribute(
			'href',
			'/profile/Thrall-1234'
		);

		await fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
		expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/profile/Thrall-1234`);
		expect(await screen.findByRole('button', { name: 'Link copied' })).toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: 'Make it private' }));
		expect(fetch).toHaveBeenCalledWith(
			'/api/account/profile',
			expect.objectContaining({ body: JSON.stringify({ public: false }) })
		);
		await waitFor(() => expect(invalidate).toHaveBeenCalledWith('app:account'));
	});

	it('says when the choice did not save', async () => {
		vi.mocked(fetch).mockImplementation(async () => new Response('{}', { status: 500 }));
		vi.spyOn(console, 'error').mockImplementation(() => {});
		show(pageData({ path: '/profile/Thrall-1234', public: false }));

		await fireEvent.click(screen.getByRole('button', { name: 'Make my profile public' }));

		expect(await within(section()).findByRole('alert')).toHaveTextContent("That didn't save.");
		expect(invalidate).not.toHaveBeenCalled();
	});

	it('has no such section for an account without a BattleTag, or signed out', () => {
		const shown = show(pageData(null));
		expect(screen.queryByRole('heading', { name: 'Public profile' })).toBeNull();
		expect(screen.getByRole('heading', { name: 'Characters' })).toBeInTheDocument();
		shown.unmount();

		show(pageData(null, false));
		expect(screen.queryByRole('heading', { name: 'Public profile' })).toBeNull();
	});

	it('tells a visitor that signing in makes a public profile', () => {
		show(pageData(null, false));
		expect(
			screen.getByText(
				/Signing in also gives you a public profile under your BattleTag, which you can make private here\./
			)
		).toBeInTheDocument();
	});
});
