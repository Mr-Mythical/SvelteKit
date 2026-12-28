import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { page } from '$app/state';
import { invalidate } from '$app/navigation';
import {
	FULL_BAR_CHARACTERS,
	gradientBar,
	gradientScore,
	ladder
} from '$lib/calculations/gradient';
import { gradientView, points } from '$lib/calculations/gradientView';
import type { ScoreTiers } from '$lib/calculations/scoreColor';
import type { ScoredCharacter } from '$lib/server/accountScores';
import { PAGE_SEO } from '$lib/data/seoCopy';
import { SITE_LOGO } from '$lib/seo';
import { accountChanged } from '$lib/account/accountStore.svelte';
import Page from '../+page.svelte';

vi.mock('$lib/auth/client', () => ({ signIn: vi.fn() }));
vi.mock('$lib/account/accountStore.svelte', async (importOriginal) => ({
	...(await importOriginal<object>()),
	accountChanged: vi.fn()
}));

const tiers: ScoreTiers = [
	[4350, 'ff8000'],
	[3700, 'a335ee'],
	[3000, '0070dd'],
	[2200, '1eff00'],
	[200, 'ffffff']
];
const bar = gradientBar(tiers)!;
const scoreOf = (scores: number[]) => points(gradientScore(bar, scores));

const EXAMPLE = [3250, 2900, 2880, 2400, 1900];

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
		checked,
		hidden: false
	};
}

type Account = {
	characters: ScoredCharacter[];
	due: number;
	unchecked: number;
	checkedAt: Date | null;
};

function account(characters: ScoredCharacter[], due = 0): Account {
	return {
		characters,
		due,
		unchecked: characters.filter((c) => !c.checked).length,
		checkedAt: new Date()
	};
}

type Leader = {
	rank: number;
	name: string;
	className: string | null;
	href: string;
	scores: number[];
	you: boolean;
};
type Leaderboard = { entries: Leader[]; builtAt: Date };

function leader(rank: number, you = false): Leader {
	return {
		rank,
		name: `Leader${rank}`,
		className: 'Priest',
		href: `/character/eu/draenor/leader${rank}`,
		scores: [3600 - rank * 5, 2900 - rank * 5],
		you
	};
}

const board = (entries: Leader[]): Leaderboard => ({ entries, builtAt: new Date() });

function pageData(
	overrides: {
		account?: Account | null;
		linked?: string | null;
		loadFailed?: boolean;
		profile?: { public: boolean; main: { name: string; href: string } | null } | null;
		leaderboard?: Leaderboard | null;
	} = {}
) {
	const signedIn = overrides.account !== undefined && overrides.account !== null;
	return {
		session: signedIn ? { user: { id: 'u1', name: 'Player#1234' }, expires: '2027-01-01' } : null,
		supporter: false,
		scoreTiers: tiers,
		account: null,
		loadFailed: false,
		linked: null,
		profile: null,
		leaderboard: null,
		...overrides
	};
}

// The page's own data type comes from its loaders; the tests pass the part it reads.
const show = (data: ReturnType<typeof pageData>) =>
	render(Page, { props: { data: data as never } });

const field = () => screen.getByLabelText('Scores, separated by commas') as HTMLInputElement;
const figures = () => screen.getAllByRole('img', { name: /^Gradient score / });

beforeEach(() => {
	page.data.scoreTiers = tiers;
	(page as unknown as { url: URL }).url = new URL('https://mrmythical.com/gradient');
	vi.spyOn(globalThis, 'fetch');
});

afterEach(() => {
	delete page.data.scoreTiers;
	(page as unknown as { url: URL }).url = new URL('http://localhost/');
	document.head.innerHTML = '';
	vi.restoreAllMocks();
	vi.mocked(invalidate).mockClear();
});

describe('Gradient Grinder, signed out', () => {
	it('shows the gradient of the example scores and asks to sign in', () => {
		show(pageData());

		expect(screen.getByRole('button', { name: /Sign in with Battle\.net/ })).toBeInTheDocument();
		expect(screen.getByRole('heading', { name: 'Try it with any scores' })).toBeInTheDocument();
		expect(screen.queryByRole('heading', { name: 'Your gradient' })).toBeNull();
		expect(field().value).toBe('3250, 2900, 2880, 2400, 1900');
		expect(figures()).toHaveLength(1);
		expect(figures()[0]).toHaveAccessibleName(
			new RegExp(`^Gradient score ${scoreOf(EXAMPLE).replace('.', '\\.')} of 100\\.`)
		);
		expect(document.title).toBe('Gradient Grinder: Mythic+ Alt Challenge | Mr. Mythical');
		expect(fetch).not.toHaveBeenCalled();
	});

	it('explains the rules and lists the stretches of a full bar', () => {
		show(pageData());

		const rules = screen.getByRole('heading', { name: 'How a gradient is scored' })
			.parentElement as HTMLElement;
		expect(within(rules).getAllByRole('listitem')).toHaveLength(3);
		const table = within(rules).getByRole('table');
		// One row per stretch, under the header row.
		expect(within(table).getAllByRole('row')).toHaveLength(FULL_BAR_CHARACTERS + 1);
		// Each row names its stretch for screen readers, not only a colour swatch.
		expect(
			within(table).getByRole('cell', { name: `Stretch 1 of ${FULL_BAR_CHARACTERS}` })
		).toBeInTheDocument();
		// The ratio comes from the ladder: with 13 stretches and a top worth of 5 it is about 4.
		const steps = ladder(bar);
		const worths = steps.map((step) => step.worth);
		const ratio = Math.round(Math.max(...worths) / Math.min(...worths));
		expect(rules).toHaveTextContent(
			`The highest stretch is worth about ${ratio} times the lowest.`
		);
	});

	it('scores what is typed, with thousands separators read as part of a score', async () => {
		show(pageData());

		await fireEvent.input(field(), { target: { value: '3,000 and 2500' } });

		expect(figures()[0]).toHaveAccessibleName(
			new RegExp(`^Gradient score ${scoreOf([3000, 2500]).replace('.', '\\.')} of 100\\.`)
		);
		expect(screen.getByRole('button', { name: 'Back to the example' })).toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: 'Back to the example' }));
		expect(field().value).toBe('3250, 2900, 2880, 2400, 1900');
	});

	it('asks for a score when the field has none', async () => {
		show(pageData());

		await fireEvent.input(field(), { target: { value: 'no scores here' } });

		expect(screen.getByText('Type at least one score.')).toBeInTheDocument();
		expect(screen.queryByText('What adds the most')).toBeNull();
	});

	it('says so when the score colours did not load', () => {
		delete page.data.scoreTiers;
		show(pageData());

		expect(screen.getByText(/score colours can't be loaded right now/)).toBeInTheDocument();
		expect(screen.queryByRole('img', { name: /^Gradient score / })).toBeNull();
	});
});

describe('Gradient Grinder, a shared link', () => {
	it('shows the scores in the link under the page’s own title', () => {
		(page as unknown as { url: URL }).url = new URL(
			'https://mrmythical.com/gradient?scores=4150,3700,3300'
		);
		show(pageData({ linked: '4150, 3700, 3300' }));

		expect(screen.getByRole('heading', { name: 'The gradient in this link' })).toBeInTheDocument();
		expect(field().value).toBe('4150, 3700, 3300');
		expect(document.title).toBe(PAGE_SEO.gradient.title);
		expect(document.querySelector('meta[property="og:title"]')?.getAttribute('content')).toBe(
			PAGE_SEO.gradient.title
		);
		expect(document.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
			'https://mrmythical.com/gradient'
		);
		// Nothing to go back to: the link's scores are what the visitor came for.
		expect(screen.queryByRole('button', { name: /^Back to/ })).toBeNull();
	});

	const meta = (name: string) =>
		document
			.querySelector(`meta[property="${name}"], meta[name="${name}"]`)
			?.getAttribute('content');

	it('has no picture of its own for a link with scores, nor for the page without', () => {
		const linked = show(pageData({ linked: '4150, 3700, 3300' }));
		expect(meta('og:image')).toBe(SITE_LOGO);
		expect(meta('og:image:width')).toBeUndefined();
		linked.unmount();
		document.head.innerHTML = '';

		show(pageData());
		expect(meta('og:image')).toBe(SITE_LOGO);
		expect(meta('og:image:width')).toBeUndefined();
	});

	it('keeps what was typed when the page reloads its data, and follows a new link', async () => {
		const { rerender } = show(pageData({ linked: '4150, 3700, 3300' }));

		await fireEvent.input(field(), { target: { value: '3000' } });
		await rerender({ data: pageData({ linked: '4150, 3700, 3300' }) as never });
		expect(field().value).toBe('3000');
		expect(screen.getByRole('heading', { name: 'Try it with any scores' })).toBeInTheDocument();

		await rerender({ data: pageData({ linked: '2500, 2000' }) as never });
		expect(field().value).toBe('2500, 2000');
		expect(screen.getByRole('heading', { name: 'The gradient in this link' })).toBeInTheDocument();

		await rerender({ data: pageData() as never });
		expect(field().value).toBe('3250, 2900, 2880, 2400, 1900');
	});

	it("puts the link's gradient above the visitor's own", () => {
		show(pageData({ linked: '4150, 3700, 3300', account: account([character('Jaina', 2900)]) }));

		const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
		expect(headings.slice(0, 2)).toEqual(['The gradient in this link', 'Your gradient']);
		expect(screen.getByRole('button', { name: 'Back to my characters' })).toBeInTheDocument();
	});
});

describe('Gradient Grinder, signed in', () => {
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

	it('lists the characters that light the bar and names the ones left without a colour', () => {
		// The test is about a crowded account: more characters than fit under the highest.
		expect(view.lighting).toBeGreaterThan(1);
		expect(view.lighting).toBeLessThan(scores.length);

		show(pageData({ account: account(roster) }));

		expect(screen.queryByRole('button', { name: /Sign in with Battle\.net/ })).toBeNull();
		const own = screen.getByRole('heading', { name: 'Your gradient' }).closest('section')!;
		expect(within(own).getByRole('img')).toHaveAccessibleName(
			`Gradient score ${points(view.score)} of 100. ${view.lighting} characters light part of the colour bar.`
		);
		const rows = within(within(own).getByRole('table')).getAllByRole('row').slice(1);
		expect(rows.map((row) => within(row).getByRole('link').textContent)).toEqual(
			roster.slice(0, view.lighting).map((c) => c.name)
		);
		expect(within(rows[1]).getByText('under Thrall')).toBeInTheDocument();

		const left = scores.length - view.lighting;
		const note = within(own).getByText(new RegExp(`^No colour is left for ${left} characters?:`));
		for (const c of roster.slice(view.lighting, scores.length)) {
			expect(within(note).getByRole('link', { name: c.name })).toHaveAttribute('href', c.href);
		}
		expect(within(own).getByText(/^No Mythic\+ score this season:/)).toHaveTextContent('Khadgar');
		expect(within(own).getByText(/^Not looked up on Battle\.net yet:/)).toHaveTextContent(
			'Nikolai'
		);
		expect(fetch).not.toHaveBeenCalled();
	});

	it('names the push that adds the most, with the character and both scores', () => {
		show(pageData({ account: account(roster) }));

		const push = view.push!;
		const name = roster.filter((c) => c.score !== null)[push.index].name;
		const whole = (n: number) => Math.round(n).toLocaleString('en-US');
		const own = screen.getByRole('heading', { name: 'Your gradient' }).closest('section')!;
		const step = within(own).getAllByRole('listitem')[0];
		expect(step.textContent?.replace(/\s+/g, ' ').trim()).toBe(
			`Push ${name} from ${whole(push.from)} to ${whole(push.to)} +${points(push.gain)}`
		);
	});

	it("fills the field with the account's scores and draws their gradient once", async () => {
		show(pageData({ account: account(roster) }));

		expect(field().value).toBe(scores.join(', '));
		expect(screen.getByRole('heading', { name: 'Try other scores' })).toBeInTheDocument();
		expect(figures()).toHaveLength(1);

		await fireEvent.input(field(), { target: { value: `${scores.join(', ')}, 4000` } });

		expect(figures()).toHaveLength(2);
		const gain = gradientScore(bar, [...scores, 4000]) - view.score;
		expect(
			screen.getByText(
				new RegExp(`\\+${points(gain).replace('.', '\\.')} against your gradient\\.`)
			)
		).toBeInTheDocument();
	});

	it('copies a link to the main’s page, whose preview shows the gradient', async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		const profile = {
			public: true,
			main: { name: 'Thrall', href: '/character/eu/draenor/thrall' }
		};
		show(pageData({ account: account(roster), profile }));

		expect(
			screen.getByText(
				'The link opens the page of your main, Thrall, and its preview shows your gradient.'
			)
		).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Copy a link to share it' }));

		expect(writeText).toHaveBeenCalledWith(
			'https://mrmythical.com/character/eu/draenor/thrall?gradient'
		);
		expect(await screen.findByRole('button', { name: 'Link copied' })).toBeInTheDocument();
	});

	it('leaves characters whose page is hidden out of the gradient, and names them', () => {
		const hiddenAlt = { ...character('Jaina', 3000), hidden: true };
		show(pageData({ account: account([character('Thrall', 3250), hiddenAlt]) }));
		expect(figures()[0]).toHaveAccessibleName(
			new RegExp(`^Gradient score ${scoreOf([3250]).replace('.', '\\.')} of 100\\.`)
		);
		expect(screen.getByText(/^Page hidden, so left out of your gradient/)).toHaveTextContent(
			'Page hidden, so left out of your gradient: Jaina.'
		);
	});

	it('shows the link to copy by hand when the browser will not copy it', async () => {
		const writeText = vi.fn().mockRejectedValue(new Error('denied'));
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		const profile = {
			public: true,
			main: { name: 'Thrall', href: '/character/eu/draenor/thrall' }
		};
		show(pageData({ account: account(roster), profile }));
		await fireEvent.click(screen.getByRole('button', { name: 'Copy a link to share it' }));
		expect(
			await screen.findByRole('link', {
				name: 'https://mrmythical.com/character/eu/draenor/thrall?gradient'
			})
		).toBeInTheDocument();
	});

	it('offers no link to share when the profile is private, and says why', () => {
		show(
			pageData({
				account: account(roster),
				profile: { public: false, main: { name: 'Thrall', href: '/character/eu/draenor/thrall' } }
			})
		);

		expect(screen.queryByRole('button', { name: 'Copy a link to share it' })).toBeNull();
		const link = screen.getByRole('link', { name: 'your profile' });
		expect(link).toHaveAttribute('href', '/profile#public-profile');
		expect(link.closest('p')).toHaveTextContent(
			'The pages of your max-level characters show this gradient too, with a link to your main character, unless you made your profile private.'
		);
	});

	it('still copies a link with the scores for the scores typed in', async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		show(pageData());

		await fireEvent.input(field(), { target: { value: '3000, 2500' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Copy a link to this gradient' }));
		expect(writeText).toHaveBeenCalledWith('https://mrmythical.com/gradient?scores=3000,2500');
	});

	it('asks Battle.net for the scores that are due until none remain', async () => {
		const answers = [
			{ updated: 20, failed: 0, remaining: 7 },
			{ updated: 6, failed: 1, remaining: 0 }
		];
		vi.mocked(fetch).mockImplementation(async () => Response.json(answers.shift()));
		show(pageData({ account: account(roster, 27) }));

		expect(screen.getByText(/Asking Battle\.net for your characters' scores/)).toBeInTheDocument();
		await waitFor(() =>
			expect(
				screen.getByText(
					"Battle.net didn't answer for 1 character. Open the page again in a while to try again."
				)
			).toBeInTheDocument()
		);
		expect(fetch).toHaveBeenCalledTimes(2);
		expect(fetch).toHaveBeenCalledWith(
			'/api/account/scores',
			expect.objectContaining({ method: 'POST', body: JSON.stringify({ asked: false }) })
		);
		expect(invalidate).toHaveBeenCalledTimes(2);
		expect(invalidate).toHaveBeenCalledWith('app:gradient');
	});

	it('says when a refresh was asked for too soon', async () => {
		vi.mocked(fetch).mockImplementation(async () =>
			Response.json({ updated: 0, failed: 0, remaining: 0 })
		);
		show(pageData({ account: account(roster) }));

		await fireEvent.click(screen.getByRole('button', { name: 'Refresh scores' }));

		expect(
			await screen.findByText(/Every character was looked up in the last five minutes\./)
		).toBeInTheDocument();
		expect(fetch).toHaveBeenCalledWith(
			'/api/account/scores',
			expect.objectContaining({ body: JSON.stringify({ asked: true }) })
		);
		expect(invalidate).not.toHaveBeenCalled();
	});

	it('tells the rest of the site about the scores that changed, even when a later batch fails', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const answers = [
			Response.json({ updated: 20, failed: 0, remaining: 7 }),
			new Response('down', { status: 503 })
		];
		vi.mocked(fetch).mockImplementation(async () => answers.shift()!);
		show(pageData({ account: account(roster, 27) }));

		expect(
			await screen.findByText("Battle.net didn't answer. Try again in a minute.")
		).toBeInTheDocument();
		expect(fetch).toHaveBeenCalledTimes(2);
		expect(accountChanged).toHaveBeenCalledTimes(1);
	});

	it('says when Battle.net fails', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		vi.mocked(fetch).mockImplementation(async () => new Response('down', { status: 503 }));
		show(pageData({ account: account(roster) }));

		await fireEvent.click(screen.getByRole('button', { name: 'Refresh scores' }));

		expect(
			await screen.findByText("Battle.net didn't answer. Try again in a minute.")
		).toBeInTheDocument();
	});

	it('points an account without max-level characters to its profile', () => {
		show(pageData({ account: account([]) }));

		expect(
			screen.getByText(/There are no max-level characters on this account yet/)
		).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'refresh them on your profile' })).toHaveAttribute(
			'href',
			'/profile#characters'
		);
		expect(screen.queryByRole('button', { name: 'Refresh scores' })).toBeNull();
	});

	it('shows an empty bar when no character has a score yet', () => {
		show(pageData({ account: account([character('Medivh', null), character('Garona', null)]) }));

		const own = screen.getByRole('heading', { name: 'Your gradient' }).closest('section')!;
		expect(within(own).getByRole('img')).toHaveAccessibleName(
			'Gradient score 0.0 of 100. 0 characters light part of the colour bar.'
		);
		expect(
			within(own).getByText('None of your characters has a Mythic+ score this season yet.')
		).toBeInTheDocument();
		expect(within(own).queryByRole('table')).toBeNull();
		expect(field().value).toBe('3250, 2900, 2880, 2400, 1900');
	});

	it('says so when the characters did not load', () => {
		show({
			...pageData({ loadFailed: true }),
			session: pageData({ account: account([]) }).session
		});

		expect(screen.getByRole('alert')).toHaveTextContent(
			"Your characters didn't load. Reload the page to try again."
		);
	});
});

describe('Gradient Grinder, the leaderboard', () => {
	const section = () => screen.getByRole('heading', { name: 'Leaderboard' }).closest('section')!;

	it('lists players under their main, with their gradient and number of characters', () => {
		show(pageData({ leaderboard: board([leader(1), leader(2)]) }));

		const rows = within(within(section()).getByRole('table')).getAllByRole('row').slice(1);
		expect(rows).toHaveLength(2);
		const first = rows[0];
		expect(within(first).getByRole('link', { name: 'Leader1' })).toHaveAttribute(
			'href',
			'/character/eu/draenor/leader1'
		);
		const score = scoreOf([3595, 2895]);
		expect(
			within(first)
				.getAllByRole('cell')
				.map((cell) => cell.textContent?.trim())
		).toEqual(['1', 'Leader1', score, '2']);
		expect(within(first).getByTitle(`Gradient score ${score} of 100`)).toBeInTheDocument();
	});

	it('shows the top 25 until asked for all', async () => {
		const entries = Array.from({ length: 40 }, (_, i) => leader(i + 1));
		show(pageData({ leaderboard: board(entries) }));

		const rows = () => within(within(section()).getByRole('table')).getAllByRole('row').slice(1);
		expect(rows()).toHaveLength(25);
		await fireEvent.click(screen.getByRole('button', { name: 'Show all 40' }));
		expect(rows()).toHaveLength(40);
		await fireEvent.click(screen.getByRole('button', { name: 'Show the top 25' }));
		expect(rows()).toHaveLength(25);
	});

	it('marks the viewer’s own place', () => {
		show(
			pageData({
				account: account([character('Thrall', 3250)]),
				profile: { public: true, main: { name: 'Thrall', href: '/character/eu/draenor/thrall' } },
				leaderboard: board([leader(1), leader(2, true)])
			})
		);
		expect(within(section()).getByText(/^You are/)).toHaveTextContent(
			`You are #2 with ${scoreOf([3590, 2890])}.`
		);
		expect(within(section()).getByText('You')).toBeInTheDocument();
	});

	it('says why a signed-in player is not on it', () => {
		const entries = Array.from({ length: 100 }, (_, i) => leader(i + 1));
		const own = account([character('Thrall', 2000)]);
		const { unmount } = show(
			pageData({
				account: own,
				profile: { public: true, main: { name: 'Thrall', href: '/character/eu/draenor/thrall' } },
				leaderboard: board(entries)
			})
		);
		expect(within(section()).getByText(/^Your gradient of/)).toHaveTextContent(
			`Your gradient of ${scoreOf([2000])} is not on the list yet; the lowest on it has ${scoreOf([3100, 2400])}.`
		);
		unmount();

		const { unmount: done } = show(
			pageData({
				account: own,
				profile: { public: false, main: { name: 'Thrall', href: '/character/eu/draenor/thrall' } },
				leaderboard: board(entries)
			})
		);
		expect(within(section()).getByText(/^You are not on the list/)).toHaveTextContent(
			'You are not on the list: your profile is private.'
		);
		done();

		show(
			pageData({ account: own, profile: { public: true, main: null }, leaderboard: board(entries) })
		);
		expect(within(section()).getByText(/^You are not on the list/)).toHaveTextContent(
			'You are not on the list: the pages of all your characters are hidden.'
		);
	});

	it('says nothing about a place to a visitor, and has a word for an empty list', () => {
		show(pageData({ leaderboard: board([]) }));
		expect(within(section()).queryByText(/^You/)).toBeNull();
		expect(within(section()).getByText('No gradients on the list yet.')).toBeInTheDocument();
	});

	it('has no section when there is no list to show', () => {
		show(pageData({ leaderboard: null }));
		expect(screen.queryByRole('heading', { name: 'Leaderboard' })).toBeNull();
	});
});
