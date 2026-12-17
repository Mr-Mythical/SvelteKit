import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { invalidate } from '$app/navigation';
import { signOut } from '@auth/sveltekit/client';
import { recentCharacters } from '$lib/stores/recentCharacters';
import { recentReports } from '$lib/stores/recentReports';
import type { AccountCharacter, AccountSummary } from '$lib/account/types';
import Page from '../+page.svelte';

vi.mock('@auth/sveltekit/client', () => ({ signIn: vi.fn(), signOut: vi.fn() }));

type OwnProfile = NonNullable<AccountSummary['profile']>;

function character(name: string, score: number | null): AccountCharacter {
	return {
		name,
		region: 'eu',
		realm: 'tarren-mill',
		realmName: 'Tarren Mill',
		className: 'Shaman',
		level: 90,
		score,
		href: `/character/eu/tarren-mill/${name.toLowerCase()}`
	};
}

const CHARACTERS = [
	character('Thrall', 3250.4),
	character('Jaina', 2900),
	character('Valeera', null)
];
const key = (name: string) => `eu:tarren-mill:${name.toLowerCase()}`;
const main = (name: string): OwnProfile['main'] => ({
	key: key(name),
	name,
	className: 'Shaman',
	href: `/character/eu/tarren-mill/${name.toLowerCase()}`,
	score: 3250
});
const own = (changes: Partial<OwnProfile> = {}): OwnProfile => ({
	public: true,
	picked: key('Thrall'),
	main: main('Thrall'),
	...changes
});

function pageData(
	profile: AccountSummary['profile'],
	opts: { signedIn?: boolean; characters?: AccountCharacter[] } = {}
) {
	const { signedIn = true, characters = CHARACTERS } = opts;
	const account: AccountSummary = {
		characters,
		teams: [],
		guilds: [],
		discordLinked: false,
		profile
	};
	return {
		session: signedIn ? { user: { id: 'u1', name: 'Thrall#1234' }, expires: '2027-01-01' } : null,
		supporter: false,
		scoreTiers: null,
		account: signedIn ? account : null,
		loadFailed: false,
		discordInstallUrl: null
	};
}

// The page's own data type comes from its loaders; the tests pass the part it reads.
const show = (data: ReturnType<typeof pageData>) =>
	render(Page, { props: { data: data as never } });

const section = () =>
	screen.getByRole('heading', { name: 'Public profile' }).closest('section') as HTMLElement;
const picker = () => within(section()).getByLabelText('Main character') as HTMLSelectElement;
const posted = (path: string) =>
	vi
		.mocked(fetch)
		.mock.calls.filter(([url]) => url === path)
		.map(([, init]) => JSON.parse(String(init?.body)));

beforeEach(() => {
	vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({}));
});

afterEach(() => {
	document.head.innerHTML = '';
	vi.restoreAllMocks();
	vi.mocked(invalidate).mockClear();
});

describe('the account page, public profile', () => {
	it('says the main character is the public profile and links its page', () => {
		show(pageData(own()));
		expect(
			within(section()).getByText(
				/Your main character is your public profile\. The page of each of your max-level characters shows the gradient of your whole account and names your main, guild pages list you under it, and a high enough gradient puts you on the Gradient Grinder leaderboard under it\./
			)
		).toBeInTheDocument();
		expect(within(section()).getByRole('link', { name: "Open Thrall's page" })).toHaveAttribute(
			'href',
			'/character/eu/tarren-mill/thrall'
		);
	});

	it('shows no BattleTag link: there is no page under the BattleTag', () => {
		show(pageData(own()));
		expect(
			within(section()).getByText(/Your BattleTag is not shown anywhere\./)
		).toBeInTheDocument();
		expect(within(section()).queryByRole('button', { name: /Copy link/ })).toBeNull();
		for (const link of within(section()).getAllByRole('link')) {
			expect(link.getAttribute('href')).not.toMatch(/^\/profile\//);
		}
	});

	it('makes a public profile private', async () => {
		show(pageData(own()));
		await fireEvent.click(screen.getByRole('button', { name: 'Make it private' }));
		expect(posted('/api/account/profile')).toEqual([{ public: false }]);
		await waitFor(() => expect(invalidate).toHaveBeenCalledWith('app:account'));
	});

	it('says a public profile also goes into the addons, once a day', () => {
		show(pageData(own()));
		expect(
			within(section()).getByText(
				/The same ranking, up to 2,000 accounts with their scored characters, goes into the data of the Mr\. Mythical addons, updated once a day\./
			)
		).toBeInTheDocument();
	});

	it('says a private profile leaves the addons at their next update', () => {
		show(pageData(own({ public: false })));
		expect(
			within(section()).getByText(
				/The daily update of the Mr\. Mythical addons' data leaves you out from the next one on; copies players already downloaded keep the old data until they update\./
			)
		).toBeInTheDocument();
	});

	it('says a private profile is private and makes it public', async () => {
		show(pageData(own({ public: false })));
		expect(
			within(section()).getByText(
				/Your profile is private\. Your characters' pages show no gradient and don't name your main, and guild pages and the Gradient Grinder leaderboard don't list you\./
			)
		).toBeInTheDocument();
		expect(
			within(section()).getByText(/Your BattleTag is not shown either way\./)
		).toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: 'Make my profile public' }));
		expect(posted('/api/account/profile')).toEqual([{ public: true }]);
		await waitFor(() => expect(invalidate).toHaveBeenCalledWith('app:account'));
	});

	it('says when the choice did not save', async () => {
		vi.mocked(fetch).mockImplementation(async () => new Response('{}', { status: 500 }));
		vi.spyOn(console, 'error').mockImplementation(() => {});
		show(pageData(own({ public: false })));

		await fireEvent.click(screen.getByRole('button', { name: 'Make my profile public' }));

		expect(await within(section()).findByRole('alert')).toHaveTextContent("That didn't save.");
		expect(invalidate).not.toHaveBeenCalled();
	});
});

describe('the account page, picking the main', () => {
	it('offers every character, with the one picked selected', () => {
		show(pageData(own({ picked: key('Jaina'), main: main('Jaina') })));
		expect([...picker().options].map((option) => option.textContent?.trim())).toEqual([
			'Highest score',
			'Thrall · Tarren Mill · 3,250',
			'Jaina · Tarren Mill · 2,900',
			'Valeera · Tarren Mill'
		]);
		expect(picker().value).toBe(key('Jaina'));
		// A picked main that is shown needs no note.
		expect(section().querySelector('.field-note')).toBeNull();
	});

	const saveButton = () => within(section()).queryByRole('button', { name: /Save main|Saving/ });

	it('stores the character that is picked when it is saved', async () => {
		show(pageData(own()));
		expect(saveButton()).toBeNull();
		await fireEvent.change(picker(), { target: { value: key('Jaina') } });
		expect(posted('/api/account/main')).toEqual([]);
		await fireEvent.click(saveButton()!);
		expect(posted('/api/account/main')).toEqual([{ character: key('Jaina') }]);
		await waitFor(() => expect(invalidate).toHaveBeenCalledWith('app:account'));
	});

	it('goes back to the highest score', async () => {
		show(pageData(own()));
		await fireEvent.change(picker(), { target: { value: '' } });
		await fireEvent.click(saveButton()!);
		expect(posted('/api/account/main')).toEqual([{ character: null }]);
	});

	it('saves nothing while the keyboard steps through the list, and never locks it', async () => {
		show(pageData(own()));
		// Arrow keys on a closed list fire a change at every step.
		for (const name of ['Jaina', 'Valeera', 'Jaina']) {
			await fireEvent.change(picker(), { target: { value: key(name) } });
			expect(picker()).not.toBeDisabled();
		}
		expect(fetch).not.toHaveBeenCalled();
		// Back on the saved main, there is nothing to save.
		await fireEvent.change(picker(), { target: { value: key('Thrall') } });
		expect(saveButton()).toBeNull();
	});

	it('keeps the keyboard on the list while it saves and after', async () => {
		let answer: (response: Response) => void = () => {};
		vi.mocked(fetch).mockImplementation(
			() => new Promise<Response>((resolve) => (answer = resolve))
		);
		show(pageData(own()));
		await fireEvent.change(picker(), { target: { value: key('Jaina') } });
		const button = saveButton()!;
		button.focus();
		await fireEvent.click(button);

		// Saving: the button says so and keeps the focus, and the list stays usable.
		expect(button).toHaveTextContent('Saving…');
		expect(button).not.toBeDisabled();
		expect(button).toHaveAttribute('aria-disabled', 'true');
		expect(document.activeElement).toBe(button);
		expect(picker()).not.toBeDisabled();
		expect(section().querySelector('[aria-busy="true"]')).not.toBeNull();
		// A second press while it saves sends nothing more.
		await fireEvent.click(button);
		expect(posted('/api/account/main')).toHaveLength(1);

		answer(Response.json({}));
		await waitFor(() => expect(saveButton()).toBeNull());
		await waitFor(() => expect(document.activeElement).toBe(picker()));
	});

	it('leaves the focus where the visitor moved it while the main saved', async () => {
		let answer: (response: Response) => void = () => {};
		vi.mocked(fetch).mockImplementation(
			() => new Promise<Response>((resolve) => (answer = resolve))
		);
		show(pageData(own()));
		await fireEvent.change(picker(), { target: { value: key('Jaina') } });
		const button = saveButton()!;
		button.focus();
		await fireEvent.click(button);

		// While it saves, the visitor tabs on to the visibility button.
		const elsewhere = within(section()).getByRole('button', { name: /private/i });
		elsewhere.focus();
		answer(Response.json({}));
		await waitFor(() => expect(saveButton()).toBeNull());
		await waitFor(() => expect(invalidate).toHaveBeenCalledWith('app:account'));
		expect(document.activeElement).toBe(elsewhere);
	});

	it('names the main that stands in until one is picked', () => {
		show(pageData(own({ picked: null })));
		expect(picker().value).toBe('');
		expect(
			within(section()).getByText('Thrall is your main now, as your highest score.')
		).toBeInTheDocument();
	});

	it('treats a picked main that left the account as none', () => {
		show(pageData(own({ picked: 'eu:tarren-mill:gone' })));
		expect(picker().value).toBe('');
		expect(
			within(section()).getByText('Thrall is your main now, as your highest score.')
		).toBeInTheDocument();
	});

	it('says who stands in for a picked main whose page is hidden', () => {
		show(pageData(own({ picked: key('Valeera'), main: main('Thrall') })));
		expect(picker().value).toBe(key('Valeera'));
		expect(
			within(section()).getByText(
				"Valeera's page is hidden, so Thrall stands in as your main for others."
			)
		).toBeInTheDocument();
		expect(within(section()).getByRole('link', { name: "Open Thrall's page" })).toBeInTheDocument();
	});

	it('says when the main could not be changed', async () => {
		vi.mocked(fetch).mockImplementation(async () => new Response('{}', { status: 500 }));
		vi.spyOn(console, 'error').mockImplementation(() => {});
		show(pageData(own()));

		await fireEvent.change(picker(), { target: { value: key('Jaina') } });
		await fireEvent.click(saveButton()!);

		expect(await within(section()).findByRole('alert')).toHaveTextContent(
			"Your main couldn't be changed. Try again in a moment."
		);
		expect(invalidate).not.toHaveBeenCalled();
		// The pick is not shown as saved: it waits next to the button, to try again.
		expect(picker().value).toBe(key('Jaina'));
		expect(saveButton()).toHaveTextContent('Save main');
		expect(within(section()).queryByText(/Thrall stands in|Jaina's page is hidden/)).toBeNull();
	});

	it('has nothing to pick, and says why, without a character others can see', () => {
		show(pageData(own({ picked: null, main: null }), { characters: [] }));
		expect(
			within(section()).getByText(
				/None of your max-level characters has a page others can see, so nothing is shown yet\./
			)
		).toBeInTheDocument();
		expect(within(section()).queryByLabelText('Main character')).toBeNull();
		expect(within(section()).queryByRole('link')).toBeNull();
		// The choice can still be made ahead of time.
		expect(within(section()).getByRole('button', { name: 'Make it private' })).toBeInTheDocument();
	});
});

describe('the account page, without a profile to show', () => {
	it('says the whole account did not load', () => {
		show({ ...pageData(null), account: null, loadFailed: true });
		expect(screen.getByRole('alert')).toHaveTextContent(
			"Your account didn't load. Reload the page to try again."
		);
		expect(screen.queryByRole('heading', { name: 'Characters' })).toBeNull();
	});

	it('has no such section when the profile did not load, or signed out', () => {
		const shown = show(pageData(null));
		expect(screen.queryByRole('heading', { name: 'Public profile' })).toBeNull();
		expect(screen.getByRole('heading', { name: 'Characters' })).toBeInTheDocument();
		shown.unmount();

		show(pageData(null, { signedIn: false }));
		expect(screen.queryByRole('heading', { name: 'Public profile' })).toBeNull();
	});

	it('tells a visitor what signing in shows of them', () => {
		show(pageData(null, { signedIn: false }));
		expect(
			screen.getByText(
				/Signing in also puts the gradient of your account on your characters' pages, with your main character as your public profile\. You can make it private here\./
			)
		).toBeInTheDocument();
	});
});

describe('the account page, signing out', () => {
	it('shows the BattleTag from the session name', () => {
		show(pageData(own()));
		const tag = document.querySelector('.tag-number');
		expect(tag).toHaveTextContent('#1234');
		expect(tag?.parentElement).toHaveTextContent('Thrall#1234');
	});

	it('clears both recent lists, offline copies included, like the menu does', async () => {
		const clearCharacters = vi.spyOn(recentCharacters, 'clear');
		const clearReports = vi.spyOn(recentReports, 'clear');
		show(pageData(own()));

		await fireEvent.click(screen.getByRole('button', { name: /Sign out/ }));

		expect(clearCharacters).toHaveBeenCalledTimes(1);
		expect(clearReports).toHaveBeenCalledTimes(1);
		expect(signOut).toHaveBeenCalledWith({ redirectTo: '/' });
	});
});
