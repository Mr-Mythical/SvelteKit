import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { page } from '$app/state';
import { invalidate } from '$app/navigation';
import { signIn } from '@auth/sveltekit/client';
import { gradientBar } from '$lib/calculations/gradient';
import { gradientView, points } from '$lib/calculations/gradientView';
import type { ScoreTiers } from '$lib/calculations/scoreColor';
import type { ScoredCharacter } from '$lib/server/accountScores';
import type { PublicProfile } from '$lib/server/publicProfile';
import Page from '../+page.svelte';

vi.mock('@auth/sveltekit/client', () => ({ signIn: vi.fn() }));

const tiers: ScoreTiers = [
	[4350, 'ff8000'],
	[3700, 'a335ee'],
	[3000, '0070dd'],
	[2200, '1eff00'],
	[200, 'ffffff']
];
const bar = gradientBar(tiers)!;

function character(name: string, score: number | null, checked = true): ScoredCharacter {
	return {
		name,
		region: 'eu',
		realm: 'draenor',
		realmName: 'Draenor',
		className: 'Mage',
		level: 90,
		score,
		href: `/character/eu/draenor/${name.toLowerCase()}`,
		checked
	};
}

// A crowded account: more characters than fit under the highest.
const roster = [
	character('Thrall', 3000.4),
	character('Jaina', 2900.2),
	character('Velen', 2800),
	character('Rexxar', 2700),
	character('Sylvanas', 2600),
	character('Anduin', 2500),
	character('Valeera', 2400),
	character('Uther', 2300),
	character('Liadrin', 2250),
	character('Khadgar', null),
	character('Nikolai', null, false)
];
const scores = roster.flatMap((c) => (c.score === null ? [] : [Math.round(c.score)]));
const view = gradientView(bar, scores);

function profile(overrides: Partial<PublicProfile> = {}): PublicProfile {
	return {
		battletag: 'Thrall#1234',
		path: '/profile/Thrall-1234',
		public: true,
		owner: false,
		characters: roster,
		hiddenCount: 0,
		guilds: [
			{
				name: 'Pugs Anonymous',
				region: 'eu',
				realmName: 'Draenor',
				href: '/guild/eu/draenor/pugs-anonymous',
				characters: 3
			}
		],
		main: null,
		supporter: false,
		due: 0,
		checkedAt: new Date(),
		...overrides
	};
}

function pageData(overrides: Partial<PublicProfile> = {}, signedIn = false) {
	return {
		session: signedIn ? { user: { id: 'u1', name: 'Player#1234' }, expires: '2027-01-01' } : null,
		supporter: false,
		scoreTiers: tiers,
		profile: profile(overrides)
	};
}

// The page's own data type comes from its loaders; the tests pass the part it reads.
const show = (data: ReturnType<typeof pageData>) =>
	render(Page, { props: { data: data as never } });

const meta = (selector: string) => document.head.querySelector(selector)?.getAttribute('content');
const ownerBox = () => screen.queryByRole('heading', { name: /Only you can see|is public/ });

beforeEach(() => {
	page.data.scoreTiers = tiers;
	(page as { url: URL }).url = new URL('https://mrmythical.com/profile/Thrall-1234');
	vi.spyOn(globalThis, 'fetch');
});

afterEach(() => {
	delete page.data.scoreTiers;
	(page as { url: URL }).url = new URL('http://localhost/');
	document.head.innerHTML = '';
	vi.restoreAllMocks();
	vi.mocked(invalidate).mockClear();
});

describe('a public profile, for a visitor', () => {
	it('shows the BattleTag, the gradient and every character', () => {
		expect(view.lighting).toBeGreaterThan(1);
		expect(view.lighting).toBeLessThan(scores.length);

		show(pageData());

		expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Thrall#1234');
		expect(
			screen.getByText(/11 max-level characters, 9 with a Mythic\+ score this season\./)
		).toBeInTheDocument();
		expect(screen.getByRole('img')).toHaveAccessibleName(
			`Gradient score ${points(view.score)} of 100. ${view.lighting} characters light part of the colour bar.`
		);
		expect(screen.getByText(points(view.score))).toBeInTheDocument();

		const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
		expect(rows.map((row) => within(row).getByRole('link').textContent)).toEqual(
			roster.map((c) => c.name)
		);
		expect(within(rows[1]).getByText('under Thrall')).toBeInTheDocument();
		// Below the ones that light the bar: no colour left, no score, not looked up.
		expect(within(rows[view.lighting]).getByText('No colour left')).toBeInTheDocument();
		expect(within(rows[9]).getByText('No Mythic+ score this season')).toBeInTheDocument();
		expect(within(rows[10]).getByText('Not looked up on Battle.net yet')).toBeInTheDocument();
		expect(fetch).not.toHaveBeenCalled();
	});

	it('has nothing of the owner controls and asks to sign in', async () => {
		show(pageData());

		expect(ownerBox()).toBeNull();
		expect(screen.queryByRole('button', { name: /Make (it|my profile)/ })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Copy link' })).toBeNull();
		// Signing in makes a public profile: the prompt says so.
		expect(
			screen.getByText(
				/you get a profile like this one from your own characters\. It is public unless you make it private\./
			)
		).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: /Sign in with Battle\.net/ }));
		expect(signIn).toHaveBeenCalledWith('battlenet');
	});

	it('points a signed-in player at their own profile instead', () => {
		show(pageData({}, true));

		expect(ownerBox()).toBeNull();
		expect(screen.queryByRole('button', { name: /Sign in with Battle\.net/ })).toBeNull();
		expect(screen.getByRole('link', { name: 'your own profile' })).toHaveAttribute(
			'href',
			'/profile#public-profile'
		);
	});

	it('names the profile in the tab and shows the gradient card in previews of the link', () => {
		show(pageData());

		expect(document.title).toBe('Thrall#1234 Mythic+ profile | Mr. Mythical');
		expect(meta('meta[name="description"]')).toBe(
			`Mythic+ profile of Thrall#1234: 11 max-level characters, highest score 3,000, gradient ${points(view.score)} of 100.`
		);
		expect(meta('meta[property="og:image"]')).toMatch(
			/^https:\/\/mrmythical\.com\/profile\/Thrall-1234\/card\.png\?v=[0-9a-z]+$/
		);
		expect(meta('meta[property="og:image:width"]')).toBe('1200');
		expect(meta('meta[name="robots"]')).toBe('noindex');
	});

	it('gives a changed gradient a new image address', async () => {
		const shown = show(pageData());
		const before = meta('meta[property="og:image"]');
		await shown.rerender({
			data: pageData({ characters: [character('Thrall', 3100), ...roster.slice(1)] }) as never
		});
		expect(meta('meta[property="og:image"]')).not.toBe(before);
		await shown.rerender({ data: pageData() as never });
		expect(meta('meta[property="og:image"]')).toBe(before);
	});

	it('links the guilds, names the main and shows the supporter badge', () => {
		show(pageData({ main: roster[1].href, supporter: true }));

		expect(screen.getByRole('link', { name: /Pugs Anonymous/ })).toHaveAttribute(
			'href',
			'/guild/eu/draenor/pugs-anonymous'
		);
		const lede = screen.getByText(/max-level characters/);
		expect(lede).toHaveTextContent('Main: Jaina.');
		expect(within(lede).getByRole('link', { name: 'Jaina' })).toHaveAttribute(
			'href',
			roster[1].href
		);
		expect(screen.getByTitle('Supports Mr. Mythical on Patreon')).toHaveAttribute(
			'href',
			'/support'
		);
	});

	it('shows an empty bar for an account without scores', () => {
		show(pageData({ characters: [character('Khadgar', null)], guilds: [] }));

		expect(
			screen.getByText(/1 max-level character, none with a Mythic\+ score this season yet\./)
		).toBeInTheDocument();
		expect(screen.getByText('0.0')).toBeInTheDocument();
		expect(
			screen.getByText('No character has a Mythic+ score this season yet.')
		).toBeInTheDocument();
		expect(screen.queryByRole('heading', { name: 'Guilds' })).toBeNull();
		expect(meta('meta[name="description"]')).toBe(
			'Mythic+ profile of Thrall#1234: 1 max-level character.'
		);
	});

	it('sums up an account whose characters all have a score', () => {
		const shown = show(pageData({ characters: roster.slice(0, 3) }));
		expect(
			screen.getByText(/3 max-level characters, all with a Mythic\+ score this season\./)
		).toBeInTheDocument();
		shown.unmount();

		show(pageData({ characters: roster.slice(0, 1) }));
		expect(
			screen.getByText(/1 max-level character with a Mythic\+ score this season\./)
		).toBeInTheDocument();
	});

	it('says so when the account has no max-level characters', () => {
		show(pageData({ characters: [], guilds: [], checkedAt: null }));

		expect(
			screen.getByText('There are no max-level characters on this account.')
		).toBeInTheDocument();
		expect(screen.getByText('0 max-level characters.')).toBeInTheDocument();
		expect(screen.queryByRole('table')).toBeNull();
	});

	it('still lists the characters when the score colours did not load', () => {
		delete page.data.scoreTiers;
		show({ ...pageData(), scoreTiers: null as never });

		expect(screen.getByText(/score colours can't be loaded right now/)).toBeInTheDocument();
		expect(screen.queryByRole('img')).toBeNull();
		for (const c of roster) {
			expect(screen.getByRole('link', { name: c.name })).toHaveAttribute('href', c.href);
		}
	});
});

describe('a profile, looking up scores', () => {
	it('asks Battle.net for the characters that are due until none remain', async () => {
		const answers = [
			{ updated: 8, failed: 0, remaining: 3 },
			{ updated: 2, failed: 1, remaining: 0 }
		];
		vi.mocked(fetch).mockImplementation(async () => Response.json(answers.shift()));
		show(pageData({ due: 11 }));

		expect(screen.getByText(/Asking Battle\.net for the characters' scores/)).toBeInTheDocument();
		await waitFor(() =>
			expect(
				screen.getByText("Battle.net didn't answer for 1 character. The page asks again later.")
			).toBeInTheDocument()
		);
		expect(fetch).toHaveBeenCalledTimes(2);
		expect(fetch).toHaveBeenCalledWith(
			'/api/profile/refresh',
			expect.objectContaining({
				method: 'POST',
				body: JSON.stringify({ battletag: 'Thrall#1234' })
			})
		);
		expect(invalidate).toHaveBeenCalledTimes(2);
		expect(invalidate).toHaveBeenCalledWith('app:profile');
	});

	it('says when Battle.net fails', async () => {
		vi.mocked(fetch).mockImplementation(async () => new Response('{}', { status: 503 }));
		vi.spyOn(console, 'error').mockImplementation(() => {});
		show(pageData({ due: 2 }));

		expect(
			await screen.findByText("Battle.net didn't answer, so some scores may be out of date.")
		).toBeInTheDocument();
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it('leaves the lookups alone for a crawler', async () => {
		const agent = vi
			.spyOn(navigator, 'userAgent', 'get')
			.mockReturnValue('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)');
		show(pageData({ due: 4 }));

		expect(
			await screen.findByText(/Scores from Battle\.net, checked just now\./)
		).toBeInTheDocument();
		expect(fetch).not.toHaveBeenCalled();
		agent.mockRestore();
	});

	it('starts over for another profile and drops the answer for the one left', async () => {
		let answer: (response: Response) => void = () => {};
		vi.mocked(fetch).mockImplementationOnce(
			() => new Promise<Response>((resolve) => (answer = resolve))
		);
		const shown = show(pageData({ due: 3 }));
		expect(fetch).toHaveBeenCalledTimes(1);

		await shown.rerender({
			data: pageData({ battletag: 'Jaina#5678', path: '/profile/Jaina-5678', due: 0 }) as never
		});
		answer(Response.json({ updated: 3, failed: 0, remaining: 0 }));
		await Promise.resolve();
		await Promise.resolve();

		expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Jaina#5678');
		expect(screen.getByText(/Scores from Battle\.net, checked just now\./)).toBeInTheDocument();
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(invalidate).not.toHaveBeenCalled();
	});
});

describe('a profile, for its owner', () => {
	const ok = (isPublic: boolean) =>
		Response.json({ path: '/profile/Thrall-1234', public: isPublic });

	it('is a private preview for an owner who made it private, until they make it public', async () => {
		vi.mocked(fetch).mockImplementation(async () => ok(true));
		show(pageData({ owner: true, public: false }, true));

		expect(screen.getByRole('heading', { name: 'Only you can see this page' })).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Copy link' })).toBeNull();
		// No card for a page nobody else can open.
		expect(meta('meta[property="og:image"]')).toBe('https://mrmythical.com/Logo.png');
		expect(screen.queryByRole('heading', { name: 'Make your own' })).toBeNull();

		await fireEvent.click(screen.getByRole('button', { name: 'Make my profile public' }));

		expect(fetch).toHaveBeenCalledWith(
			'/api/account/profile',
			expect.objectContaining({ method: 'POST', body: JSON.stringify({ public: true }) })
		);
		await waitFor(() => expect(invalidate).toHaveBeenCalledWith('app:profile'));
	});

	it('says what a public profile shows, copies its link and can be made private', async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		vi.mocked(fetch).mockImplementation(async () => ok(false));
		show(pageData({ owner: true, public: true }, true));

		expect(screen.getByRole('heading', { name: 'Your profile is public' })).toBeInTheDocument();
		expect(screen.getByText(/Anyone with the link sees your BattleTag/)).toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
		expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/profile/Thrall-1234`);
		expect(await screen.findByRole('button', { name: 'Link copied' })).toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: 'Make it private' }));
		expect(fetch).toHaveBeenCalledWith(
			'/api/account/profile',
			expect.objectContaining({ body: JSON.stringify({ public: false }) })
		);
		await waitFor(() => expect(invalidate).toHaveBeenCalledWith('app:profile'));
	});

	it('says when the choice did not save', async () => {
		vi.mocked(fetch).mockImplementation(async () => new Response('{}', { status: 500 }));
		vi.spyOn(console, 'error').mockImplementation(() => {});
		show(pageData({ owner: true, public: false }, true));

		await fireEvent.click(screen.getByRole('button', { name: 'Make my profile public' }));

		expect(await screen.findByRole('alert')).toHaveTextContent("That didn't save.");
		expect(invalidate).not.toHaveBeenCalled();
		expect(screen.getByRole('button', { name: 'Make my profile public' })).toBeEnabled();
	});

	it('tells the owner how many characters are left out as hidden', () => {
		const shown = show(pageData({ owner: true, hiddenCount: 1 }, true));
		expect(
			screen.getByText(/1 character is left out because you hid its page\./)
		).toBeInTheDocument();
		shown.unmount();

		show(pageData({ owner: true, hiddenCount: 3 }, true));
		expect(
			screen.getByText(/3 characters are left out because you hid their pages\./)
		).toBeInTheDocument();
	});

	it('points the owner of an empty account at the roster refresh', () => {
		show(pageData({ owner: true, characters: [], guilds: [] }, true));

		expect(screen.getByRole('link', { name: 'refresh them on your account page' })).toHaveAttribute(
			'href',
			'/profile#characters'
		);
	});
});
