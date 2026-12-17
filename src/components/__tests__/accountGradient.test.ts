import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { page } from '$app/state';
import { gradientBar } from '$lib/calculations/gradient';
import { gradientShape, points } from '$lib/calculations/gradientView';
import type { CharacterAccount } from '$lib/calculations/publicProfile';
import type { ScoreTiers } from '$lib/calculations/scoreColor';
import { logClientError } from '$lib/clientLog';
import AccountGradient from '../character/accountGradient.svelte';

vi.mock('$lib/clientLog', () => ({ logClientError: vi.fn() }));

const tiers: ScoreTiers = [
	[4350, 'ff8000'],
	[3700, 'a335ee'],
	[3000, '0070dd'],
	[2200, '1eff00'],
	[200, 'ffffff']
];
const bar = gradientBar(tiers)!;
const scoreOf = (scores: number[]) => points(gradientShape(bar, scores).score);

const JAINA = { region: 'eu', realm: 'tarren-mill', name: 'Jaina' };
const THRALL = { region: 'eu', realm: 'tarren-mill', name: 'Thrall' };

function account(changes: Partial<CharacterAccount> = {}): CharacterAccount {
	return {
		scores: [3250, 2900, 2100],
		characters: 4,
		main: { name: 'Thrall', className: 'Shaman', href: '/character/eu/tarren-mill/thrall' },
		isMain: false,
		owner: false,
		public: true,
		due: 0,
		...changes
	};
}

const show = (shown: CharacterAccount, character = JAINA) =>
	render(AccountGradient, { props: { account: shown, character } });

const strip = () => screen.queryByRole('region', { name: 'Account gradient' });
const refreshCalls = () =>
	vi
		.mocked(fetch)
		.mock.calls.filter(([url]) => url === '/api/gradient/refresh')
		.map(([, init]) => JSON.parse(String(init?.body)));
const answer = (progress: object) => Response.json(progress);

beforeEach(() => {
	page.data.scoreTiers = tiers;
	vi.spyOn(globalThis, 'fetch').mockImplementation(async () => answer({}));
});

afterEach(() => {
	delete page.data.scoreTiers;
	vi.restoreAllMocks();
});

describe('the account gradient on a character page', () => {
	it('shows the gradient of the account, its score and how many characters make it', () => {
		const { container } = show(account());
		expect(strip()).toBeInTheDocument();
		const score = scoreOf([3250, 2900, 2100]);
		expect(strip()).toHaveTextContent(`${score} of 100`);
		expect(strip()).toHaveTextContent('from all 4 max-level characters on this account');
		// The bar explains itself where the game is.
		expect(
			screen.getByRole('link', {
				name: `Gradient score ${score} of 100. How a gradient is scored.`
			})
		).toHaveAttribute('href', '/gradient');
		expect(container.querySelector('.mini')).not.toBeNull();
		// It brings its own colour scale: nothing else on the page sets one.
		expect((strip() as HTMLElement).style.getPropertyValue('--gradient-scale')).toContain(
			'linear-gradient('
		);
	});

	it('names and links the main on the page of another character', () => {
		show(account());
		expect(strip()).toHaveTextContent('on this account. Main: Thrall');
		expect(screen.getByRole('link', { name: 'Thrall' })).toHaveAttribute(
			'href',
			'/character/eu/tarren-mill/thrall'
		);
	});

	it('says so on the page of the main itself, without a link to it', () => {
		show(account({ isMain: true }), THRALL);
		expect(strip()).toHaveTextContent(
			'from all 4 max-level characters on this account, with this one as the main'
		);
		expect(screen.queryByRole('link', { name: 'Thrall' })).toBeNull();
	});

	it('says both for an account with two characters', () => {
		show(account({ scores: [3250, 2900], characters: 2 }));
		expect(strip()).toHaveTextContent('from both max-level characters on this account');
		expect(strip()).not.toHaveTextContent('all 2');
	});

	it('has no word about a main for an account with one character', () => {
		show(account({ scores: [3250], characters: 1, isMain: true }), THRALL);
		expect(strip()).toHaveTextContent('from the only max-level character on this account');
		expect(strip()).not.toHaveTextContent(/main/i);
	});

	it('names no account and no player', () => {
		show(account());
		expect(strip()?.textContent).not.toMatch(/#\d{3,}|battle\s?tag/i);
	});

	it('tells a visitor nothing about settings', () => {
		show(account());
		expect(screen.queryByRole('link', { name: 'Profile settings' })).toBeNull();
		expect(strip()).not.toHaveTextContent(/your/i);
	});

	it('tells the owner where it shows and where to change that', () => {
		show(account({ owner: true }));
		expect(strip()).toHaveTextContent('This is on the page of each of your max-level characters.');
		expect(screen.getByRole('link', { name: 'Profile settings' })).toHaveAttribute(
			'href',
			'/profile#public-profile'
		);
	});

	it('lets the owner copy a link to this page whose preview is the gradient', async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		show(account({ owner: true }));

		await fireEvent.click(screen.getByRole('button', { name: 'Copy a link to share it' }));
		expect(writeText).toHaveBeenCalledWith(
			`${window.location.origin}/character/eu/tarren-mill/jaina?gradient`
		);
		expect(await screen.findByRole('button', { name: 'Link copied' })).toBeInTheDocument();
	});

	it('announces the copy in a status region that was on the page before it', async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		show(account({ owner: true }));
		const status = (strip() as HTMLElement).querySelector('[aria-live="polite"]') as HTMLElement;
		expect(status).toHaveAttribute('role', 'status');
		expect(status).toHaveTextContent('');

		await fireEvent.click(screen.getByRole('button', { name: 'Copy a link to share it' }));
		await waitFor(() => expect(status).toHaveTextContent('Link copied.'));
		// The same element: only its text changed.
		expect((strip() as HTMLElement).querySelector('[aria-live="polite"]')).toBe(status);
	});

	it('shows the link to copy by hand when the browser will not copy it', async () => {
		const writeText = vi.fn().mockRejectedValue(new Error('denied'));
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		show(account({ owner: true }));

		await fireEvent.click(screen.getByRole('button', { name: 'Copy a link to share it' }));
		const url = `${window.location.origin}/character/eu/tarren-mill/jaina?gradient`;
		expect(await screen.findByRole('link', { name: url })).toHaveAttribute('href', url);
	});

	it('offers no link to visitors, nor to the owner of a private profile', () => {
		show(account());
		expect(screen.queryByRole('button', { name: 'Copy a link to share it' })).toBeNull();
		document.body.innerHTML = '';
		show(account({ owner: true, public: false }));
		expect(screen.queryByRole('button', { name: 'Copy a link to share it' })).toBeNull();
	});

	it('tells the owner of a private profile that nobody else sees it', () => {
		show(account({ owner: true, public: false }));
		expect(strip()).toHaveTextContent('Only you see this: your profile is private.');
		expect(strip()).not.toHaveTextContent('This is on the page of each');
	});

	it('shows nothing for an account without a score, or without the score colours', () => {
		const unscored = show(account({ scores: [] }));
		expect(strip()).toBeNull();
		unscored.unmount();

		delete page.data.scoreTiers;
		show(account());
		expect(strip()).toBeNull();
	});
});

describe('the account gradient, checking Battle.net', () => {
	it('asks nothing when no character is due', () => {
		show(account({ due: 0 }));
		expect(refreshCalls()).toEqual([]);
	});

	it('asks for the characters that are due and shows what comes back', async () => {
		const fresh = account({ scores: [3400, 2900, 2100, 1500], due: 0 });
		vi.mocked(fetch).mockImplementation(async () =>
			answer({ updated: 2, failed: 0, remaining: 0, account: fresh })
		);
		show(account({ due: 2 }));

		// The name goes as Battle.net spells it: the account is found by it.
		await waitFor(() => expect(refreshCalls()).toEqual([JAINA]));
		await waitFor(() =>
			expect(strip()).toHaveTextContent(`${scoreOf([3400, 2900, 2100, 1500])} of 100`)
		);
		// Nothing remains, so it does not ask again.
		expect(refreshCalls()).toHaveLength(1);
		await waitFor(() => expect(strip()).not.toHaveTextContent('Checking'));
	});

	it('says that it is checking while it waits', async () => {
		let finish: (response: Response) => void = () => {};
		vi.mocked(fetch).mockImplementation(
			() => new Promise<Response>((resolve) => (finish = resolve))
		);
		show(account({ due: 1 }));

		await waitFor(() =>
			expect(strip()).toHaveTextContent("Checking this account's characters on Battle.net…")
		);
		// Screen readers hear it through the status region.
		expect(
			screen.getByText("Checking this account's characters on Battle.net…", {
				selector: '[role="status"]'
			})
		).toBeInTheDocument();
		finish(answer({ updated: 1, failed: 0, remaining: 0, account: account() }));
		await waitFor(() => expect(strip()).not.toHaveTextContent('Checking'));
	});

	it('keeps asking while characters remain, four times at most', async () => {
		vi.mocked(fetch).mockImplementation(async () =>
			answer({ updated: 20, failed: 0, remaining: 60, account: account() })
		);
		show(account({ due: 80 }));
		await waitFor(() => expect(strip()).not.toHaveTextContent('Checking'));
		expect(refreshCalls()).toHaveLength(4);
	});

	it('stops when a call looked nothing up', async () => {
		// Another visitor's page has the lookups in hand.
		vi.mocked(fetch).mockImplementation(async () =>
			answer({ updated: 0, failed: 0, remaining: 5, account: account() })
		);
		show(account({ due: 5 }));
		await waitFor(() => expect(strip()).not.toHaveTextContent('Checking'));
		expect(refreshCalls()).toHaveLength(1);
	});

	it('fills in an account that came without a score', async () => {
		vi.mocked(fetch).mockImplementation(async () =>
			answer({ updated: 2, failed: 0, remaining: 0, account: account({ scores: [2500, 2100] }) })
		);
		show(account({ scores: [], due: 2 }));
		expect(strip()).toBeNull();
		await waitFor(() => expect(strip()).toHaveTextContent(`${scoreOf([2500, 2100])} of 100`));
	});

	it('keeps what it shows when the profile went private meanwhile', async () => {
		vi.mocked(fetch).mockImplementation(async () => new Response('{}', { status: 404 }));
		show(account({ due: 2 }));
		await waitFor(() => expect(refreshCalls()).toHaveLength(1));
		await waitFor(() => expect(strip()).not.toHaveTextContent('Checking'));
		expect(strip()).toHaveTextContent(`${scoreOf([3250, 2900, 2100])} of 100`);
		expect(logClientError).not.toHaveBeenCalled();
	});

	it('keeps what it shows when Battle.net fails, and notes the failure', async () => {
		vi.mocked(fetch).mockImplementation(async () => new Response('{}', { status: 503 }));
		show(account({ due: 2 }));
		await waitFor(() => expect(logClientError).toHaveBeenCalled());
		expect(refreshCalls()).toHaveLength(1);
		expect(strip()).toHaveTextContent(`${scoreOf([3250, 2900, 2100])} of 100`);
		await waitFor(() => expect(strip()).not.toHaveTextContent('Checking'));
	});

	it('asks nothing for a crawler', () => {
		vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
			'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
		);
		show(account({ due: 3 }));
		expect(refreshCalls()).toEqual([]);
	});

	it('drops the answer for a character the visitor has left', async () => {
		let finish: (response: Response) => void = () => {};
		vi.mocked(fetch).mockImplementationOnce(
			() => new Promise<Response>((resolve) => (finish = resolve))
		);
		const other = account({
			scores: [2000],
			characters: 1,
			isMain: true,
			main: { name: 'Rexxar', className: 'Hunter', href: '/character/eu/tarren-mill/rexxar' }
		});
		const view = show(account({ due: 2 }));
		await waitFor(() => expect(refreshCalls()).toHaveLength(1));

		// The same component now shows another character's account.
		await view.rerender({
			account: other,
			character: { region: 'eu', realm: 'tarren-mill', name: 'Rexxar' }
		});
		finish(answer({ updated: 2, failed: 0, remaining: 0, account: account({ scores: [4000] }) }));
		await new Promise((resolve) => setTimeout(resolve, 20));

		expect(strip()).toHaveTextContent(`${scoreOf([2000])} of 100`);
		expect(strip()).not.toHaveTextContent('Checking');
	});
});
