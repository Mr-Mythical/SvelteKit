import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { invalidate } from '$app/navigation';
import { page } from '$app/state';
import { signIn } from '@auth/sveltekit/client';
import { gradientBar } from '$lib/calculations/gradient';
import { gradientShape, points } from '$lib/calculations/gradientView';
import type { GuildPlayer } from '$lib/calculations/guildPlayers';
import type { ProfileCharacter } from '$lib/calculations/publicProfile';
import type { GuildView, LeaderboardEntry } from '$lib/calculations/guildView';
import type { ScoreTiers } from '$lib/calculations/scoreColor';
import { track } from '$lib/analytics/client';
import Page from '../+page.svelte';

vi.mock('@auth/sveltekit/client', () => ({ signIn: vi.fn() }));
vi.mock('$lib/analytics/client', () => ({ track: vi.fn() }));

const tiers: ScoreTiers = [
	[4350, 'ff8000'],
	[3700, 'a335ee'],
	[3000, '0070dd'],
	[2200, '1eff00'],
	[200, 'ffffff']
];
const bar = gradientBar(tiers)!;
const gradientOf = (scores: number[]) => points(gradientShape(bar, scores).score);

const key = (name: string, realm = 'tarren-mill') => `eu:${realm}:${name.toLowerCase()}`;
const href = (name: string, realm = 'tarren-mill') =>
	`/character/eu/${realm}/${name.toLowerCase()}`;

function entry(name: string, score: number, weekGain: number | null = null): LeaderboardEntry {
	return {
		key: key(name),
		href: href(name),
		displayName: name,
		className: 'Mage',
		specName: 'Fire',
		score,
		weekGain,
		gainSince: null,
		bestTimed: 12
	};
}

const view: GuildView = {
	memberCount: 6,
	maxLevelCount: 5,
	checkedCount: 5,
	pendingCount: 0,
	leaderboard: [
		entry('Thrall', 3250, 120),
		entry('Zoltan', 3100, 40),
		entry('Jaina', 2900, 30.4),
		entry('Sylvanas', 2400),
		entry('Nathanos', 2300, 15)
	],
	unscored: [],
	gainers: []
};

function character(name: string, score: number | null, realm = 'tarren-mill'): ProfileCharacter {
	return { key: key(name, realm), name, className: 'Mage', href: href(name, realm), score };
}

/** A player as the server sends them: known by their main, the first of their characters here unless given. */
function player(overrides: Partial<GuildPlayer> = {}): GuildPlayer {
	const here = overrides.here ?? [character('Thrall', 3250), character('Jaina', 2900)];
	return {
		main: here[0],
		scores: [3250, 2900, 2881],
		characters: 4,
		here,
		supporter: false,
		you: false,
		...overrides
	};
}

const windrunner = player({
	scores: [2400, 2300],
	characters: 2,
	here: [character('Sylvanas', 2400), character('Nathanos', 2300)]
});

interface Viewer {
	signedIn?: boolean;
	/** Signed in, with a character in the guild and a private profile. */
	viewerPrivate?: boolean;
}

function pageData(players: GuildPlayer[], opts: Viewer = {}) {
	return {
		session: opts.signedIn
			? { user: { id: 'u9', name: 'Viewer#9999' }, expires: '2027-01-01' }
			: null,
		supporter: false,
		scoreTiers: tiers,
		key: { region: 'eu', realm: 'tarren-mill', slug: 'pugs-anonymous' },
		guild: {
			name: 'Pugs Anonymous',
			realmName: 'Tarren Mill',
			faction: 'HORDE',
			firstSeenAt: new Date('2026-11-01T00:00:00Z')
		},
		stale: false,
		view,
		supporters: [] as string[],
		players,
		viewerPrivate: opts.viewerPrivate ?? false,
		weekStart: new Date('2026-12-02T04:00:00Z'),
		discordInstallUrl: null
	};
}

// The page's own data type comes from its loaders; the tests pass the part it reads.
const show = (players: GuildPlayer[], opts: Viewer = {}) =>
	render(Page, { props: { data: pageData(players, opts) as never } });

const board = () =>
	within(screen.getByRole('heading', { name: 'Leaderboard' }).closest('section') as HTMLElement);
const playersSection = () =>
	within(screen.getByRole('heading', { name: 'Players' }).closest('section') as HTMLElement);
const rowOf = (section: ReturnType<typeof within>, name: string | RegExp) =>
	within(section.getByRole('rowheader', { name }).closest('tr') as HTMLElement);

beforeEach(() => {
	page.data.scoreTiers = tiers;
});

afterEach(() => {
	delete page.data.scoreTiers;
	document.head.innerHTML = '';
	vi.clearAllMocks();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('the guild page, looking up members who are due', () => {
	/** The page data with this many of the five max-level members up to date. */
	const withChecked = (checkedCount: number) =>
		({
			...pageData([]),
			view: { ...view, checkedCount, pendingCount: view.maxLevelCount - checkedCount }
		}) as never;

	type Reply = { updated: number; failed: number; remaining: number } | Error;

	/** The page's lookup calls, each answered when the test says so. */
	function lookups() {
		const waiting: ((reply: Reply) => void)[] = [];
		const calls = vi.fn(
			(_url: string, _init?: RequestInit) =>
				new Promise<Response>((resolve, reject) => {
					waiting.push((reply) =>
						reply instanceof Error ? reject(reply) : resolve(new Response(JSON.stringify(reply)))
					);
				})
		);
		vi.stubGlobal('fetch', calls);
		const answer = async (reply: Reply) => {
			await waitFor(() => expect(waiting.length).toBeGreaterThan(0));
			waiting.shift()!(reply);
		};
		return { calls, answer };
	}

	/** Open the page with one member up to date; each reload brings the next count. */
	function open(...afterReload: number[]) {
		const { rerender } = render(Page, { props: { data: withChecked(1) } });
		for (const checked of afterReload) {
			vi.mocked(invalidate).mockImplementationOnce(async () => {
				await rerender({ data: withChecked(checked) });
			});
		}
	}

	const progress = () => screen.getByRole('progressbar', { name: 'Members looked up' });

	it('reads the page again after the first batch and at the end, and counts the batches between itself', async () => {
		const { calls, answer } = lookups();
		open(3, 5);
		expect(await screen.findByText(/Looking up members on Battle.net: 1 of 5 done/)).toBeVisible();
		expect(calls).toHaveBeenCalledTimes(1);
		expect(calls.mock.calls[0][0]).toBe('/api/guild/refresh');
		expect(JSON.parse(String(calls.mock.calls[0][1]?.body))).toEqual({
			region: 'eu',
			realm: 'tarren-mill',
			guild: 'pugs-anonymous'
		});

		await answer({ updated: 2, failed: 0, remaining: 2 });
		expect(await screen.findByText(/Looking up members on Battle.net: 3 of 5 done/)).toBeVisible();
		expect(invalidate).toHaveBeenCalledTimes(1);
		expect(invalidate).toHaveBeenCalledWith('app:guild');

		// The next batch comes seconds later: it is counted, and the page is not read again for it.
		await answer({ updated: 1, failed: 0, remaining: 1 });
		expect(await screen.findByText(/Looking up members on Battle.net: 4 of 5 done/)).toBeVisible();
		expect(progress()).toHaveAttribute('aria-valuenow', '4');
		expect(invalidate).toHaveBeenCalledTimes(1);

		await answer({ updated: 1, failed: 0, remaining: 0 });
		expect(await screen.findByText(/5 of 5 max-level members up to date/)).toBeVisible();
		expect(invalidate).toHaveBeenCalledTimes(2);
		expect(calls).toHaveBeenCalledTimes(3);
		expect(screen.queryByRole('progressbar')).toBeNull();
	});

	it('reads the page again during long lookups once ten seconds have passed', async () => {
		let clock = Date.now();
		vi.spyOn(Date, 'now').mockImplementation(() => clock);
		const { answer } = lookups();
		open(2, 4, 5);
		await answer({ updated: 1, failed: 0, remaining: 3 });
		await screen.findByText(/Looking up members on Battle.net: 2 of 5 done/);
		expect(invalidate).toHaveBeenCalledTimes(1);

		clock += 9_000;
		await answer({ updated: 1, failed: 0, remaining: 2 });
		await screen.findByText(/Looking up members on Battle.net: 3 of 5 done/);
		expect(invalidate).toHaveBeenCalledTimes(1);

		clock += 1_000;
		await answer({ updated: 1, failed: 0, remaining: 1 });
		await screen.findByText(/Looking up members on Battle.net: 4 of 5 done/);
		expect(invalidate).toHaveBeenCalledTimes(2);

		await answer({ updated: 1, failed: 0, remaining: 0 });
		await screen.findByText(/5 of 5 max-level members up to date/);
		expect(invalidate).toHaveBeenCalledTimes(3);
	});

	it('shows the members it reached when the lookups break off', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const { calls, answer } = lookups();
		open(3, 4);
		await answer({ updated: 2, failed: 0, remaining: 2 });
		await screen.findByText(/Looking up members on Battle.net: 3 of 5 done/);
		await answer({ updated: 1, failed: 0, remaining: 1 });
		await screen.findByText(/Looking up members on Battle.net: 4 of 5 done/);
		expect(invalidate).toHaveBeenCalledTimes(1);

		await answer(new Error('offline'));
		expect(await screen.findByText(/4 of 5 max-level members up to date/)).toBeVisible();
		expect(invalidate).toHaveBeenCalledTimes(2);
		expect(calls).toHaveBeenCalledTimes(3);
		expect(
			screen.getByText(/Battle.net stopped answering, so some members are missing/)
		).toBeVisible();
	});

	it('does not read the page again when no member could be looked up', async () => {
		const { calls, answer } = lookups();
		open();
		await answer({ updated: 0, failed: 2, remaining: 4 });
		await answer({ updated: 0, failed: 0, remaining: 4 });
		expect(
			await screen.findByText(
				/2 members could not be loaded right now and will be tried again later/
			)
		).toBeVisible();
		expect(screen.getByText(/1 of 5 max-level members up to date/)).toBeVisible();
		expect(calls).toHaveBeenCalledTimes(2);
		expect(invalidate).not.toHaveBeenCalled();
	});

	it('looks nobody up for a crawler, or when every member is up to date', async () => {
		const { calls } = lookups();
		render(Page, { props: { data: pageData([]) as never } });
		vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
			'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
		);
		render(Page, { props: { data: withChecked(1) } });
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(calls).not.toHaveBeenCalled();
		expect(screen.getByText(/1 of 5 max-level members up to date/)).toBeVisible();
	});
});

describe('the guild leaderboard, with players', () => {
	it('shows the gradient of a member whose player has a public profile', () => {
		show([player()]);
		expect(board().getByRole('columnheader', { name: 'Gradient' })).toBeInTheDocument();

		// Thrall and Jaina are one player's: each carries that player's gradient and opens the main's page.
		const label = `Gradient of Thrall's account: ${gradientOf([3250, 2900, 2881])} of 100`;
		for (const name of [/^Thrall/, /^Jaina/]) {
			const links = rowOf(board(), name).getAllByRole('link', { name: label });
			expect(links.length).toBeGreaterThan(0);
			for (const link of links) expect(link).toHaveAttribute('href', href('Thrall'));
		}
		expect(rowOf(board(), /^Zoltan/).queryByRole('link', { name: /Gradient of/ })).toBeNull();
		expect(
			board().getByText(/A gradient bar marks a member whose player signed in here/)
		).toHaveTextContent("opens their main character's page");
		// The two sentences are kept apart by a space.
		expect(board().getByText(/A gradient bar marks a member/)).toHaveTextContent(
			/are left out\. A gradient bar/
		);
	});

	it('names the account by a main that is in another guild', () => {
		show([player({ main: character('Velen', 2881, 'draenor') })]);
		const link = rowOf(board(), /^Jaina/).getAllByRole('link', {
			name: `Gradient of Velen's account: ${gradientOf([3250, 2900, 2881])} of 100`
		})[0];
		expect(link).toHaveAttribute('href', href('Velen', 'draenor'));
	});

	it('has no gradient column when no member has a public profile', () => {
		show([]);
		expect(board().queryByRole('columnheader', { name: 'Gradient' })).toBeNull();
		expect(board().queryByRole('link', { name: /Gradient of/ })).toBeNull();
		expect(board().queryByText(/A gradient bar marks a member/)).toBeNull();
	});

	it('draws every bar on one colour scale set once on the page', () => {
		const { container } = show([player(), windrunner]);
		const main = container.querySelector('main') as HTMLElement;
		expect(main.style.getPropertyValue('--gradient-scale')).toContain('linear-gradient(');
		// The bars themselves carry no colours of their own.
		for (const mini of container.querySelectorAll('.mini')) {
			expect(mini.outerHTML).not.toContain('linear-gradient');
		}
		expect(container.querySelectorAll('.mini').length).toBeGreaterThan(2);
	});
});

describe('the players of a guild', () => {
	/** The link that names each listed player: their main character. */
	const mains = (section: ReturnType<typeof within>): (HTMLAnchorElement | null)[] =>
		(section.getAllByRole('rowheader') as HTMLElement[]).map((cell) =>
			cell.querySelector<HTMLAnchorElement>('.main-name')
		);

	it('lists them, best gradient first, under their main with the account’s figures', () => {
		// Given in the order the server sends: most characters here first.
		show([windrunner, player({ supporter: true })]);
		const section = playersSection();
		expect(section.getByText('2 players with a public profile')).toBeInTheDocument();

		expect(mains(section).map((link) => link?.textContent)).toEqual(['Thrall', 'Sylvanas']);
		expect(mains(section)[0]).toHaveAttribute('href', href('Thrall'));

		const first = rowOf(section, /^Thrall/);
		// The main is named once; the player's other characters in the guild follow it.
		expect(first.getAllByRole('link', { name: 'Thrall' })).toHaveLength(1);
		expect(first.getByText('also here:')).toBeInTheDocument();
		expect(first.getByRole('link', { name: 'Jaina' })).toHaveAttribute('href', href('Jaina'));
		expect(first.getByText('Supporter')).toBeInTheDocument();
		expect(first.getByText(gradientOf([3250, 2900, 2881]))).toBeInTheDocument();
		// Four characters on the account, the highest at 3,250; their two here gained 120 and 30.4.
		const cells = first.getAllByRole('cell').map((cell) => cell.textContent?.trim());
		expect(cells.slice(-3)).toEqual(['4', '3,250', '+150']);

		const second = rowOf(section, /^Sylvanas/);
		expect(second.getByRole('link', { name: 'Nathanos' })).toBeInTheDocument();
		expect(second.queryByText('Supporter')).toBeNull();
		expect(
			second
				.getAllByRole('cell')
				.map((cell) => cell.textContent?.trim())
				.slice(-3)
		).toEqual(['2', '2,400', '+15']);
	});

	it('names no BattleTag and links no page under one', () => {
		show([windrunner, player({ you: true })], { signedIn: true });
		const section = screen.getByRole('heading', { name: 'Players' }).closest('section')!;
		expect(section.textContent).not.toMatch(/#\d{3,}/);
		for (const link of section.querySelectorAll('a')) {
			expect(link.getAttribute('href')).not.toMatch(/^\/profile\//);
		}
	});

	it('lists a player whose main is in another guild under that main', () => {
		show([player({ main: character('Velen', 2881, 'draenor') })]);
		const row = rowOf(playersSection(), /^Velen/);
		expect(row.getByRole('link', { name: 'Velen' })).toHaveAttribute(
			'href',
			href('Velen', 'draenor')
		);
		// Both of their characters here are named after it.
		expect(row.getByText('in this guild as')).toBeInTheDocument();
		expect(row.getByRole('link', { name: 'Thrall' })).toHaveAttribute('href', href('Thrall'));
		expect(row.getByRole('link', { name: 'Jaina' })).toHaveAttribute('href', href('Jaina'));
	});

	it('names six of a player’s other characters and counts the rest', () => {
		const here = Array.from({ length: 9 }, (_, i) => character(`Alt${i}`, 3000 - i * 100));
		show([player({ here, scores: here.map((c) => c.score ?? 0), characters: 9 })]);
		const row = rowOf(playersSection(), /^Alt0/);
		expect(row.getByRole('link', { name: 'Alt6' })).toBeInTheDocument();
		expect(row.queryByRole('link', { name: 'Alt7' })).toBeNull();
		// There is no page that lists the rest, so the count is plain text.
		expect(row.getByText('2 more').closest('a')).toBeNull();
	});

	it('adds no line for a player whose only character here is the main', () => {
		show([player({ here: [character('Thrall', 3250)] })]);
		const row = rowOf(playersSection(), /^Thrall/);
		expect(row.queryByText('also here:')).toBeNull();
		expect(row.queryByText('in this guild as')).toBeNull();
	});

	it('shows a player without scores with an empty bar and no figures', () => {
		// Khadgar has no score, so the leaderboard does not list it and it gained nothing.
		show([player({ scores: [], here: [character('Khadgar', null)], characters: 1 })]);
		const row = rowOf(playersSection(), /^Khadgar/);
		expect(row.getByText('0.0')).toBeInTheDocument();
		const cells = row.getAllByRole('cell').map((cell) => cell.textContent?.trim());
		expect(cells.slice(-3)).toEqual(['1', '—', '—']);
	});

	it('shows 25 players until asked for all of them', async () => {
		const many = Array.from({ length: 30 }, (_, i) =>
			player({ scores: [3000 - i * 10], here: [character(`Alt${i}`, 3000 - i * 10)] })
		);
		show(many);
		const section = playersSection();
		expect(section.getAllByRole('rowheader')).toHaveLength(25);
		await fireEvent.click(section.getByRole('button', { name: 'Show all 30' }));
		expect(section.getAllByRole('rowheader')).toHaveLength(30);
		await fireEvent.click(section.getByRole('button', { name: 'Show the top 25' }));
		expect(section.getAllByRole('rowheader')).toHaveLength(25);
	});

	it('still lists the players when the score colours did not load', () => {
		delete page.data.scoreTiers;
		const { container } = show([windrunner, player()]);
		// No bars anywhere, and the order the server sent.
		expect(container.querySelector('.mini')).toBeNull();
		expect(board().queryByRole('columnheader', { name: 'Gradient' })).toBeNull();
		const section = playersSection();
		expect(mains(section).map((link) => link?.textContent)).toEqual(['Sylvanas', 'Thrall']);
		expect(rowOf(section, /^Thrall/).getAllByRole('cell')[1]).toHaveTextContent('—');
	});
});

describe('the players of a guild, for someone who is not listed', () => {
	it('offers a visitor to sign in and says the profile will be public', async () => {
		show([]);
		const section = playersSection();
		expect(
			section.getByText('No player in this guild has a public profile here yet.')
		).toBeInTheDocument();
		expect(
			section.getByText(
				'In this guild? Sign in with Battle.net and you are listed here under your main character, with your gradient. Your profile is public unless you make it private.'
			)
		).toBeInTheDocument();
		await fireEvent.click(section.getByRole('button', { name: 'Sign in with Battle.net' }));
		expect(signIn).toHaveBeenCalledWith('battlenet');
		expect(track).toHaveBeenCalledWith('sign_in_click', 'guild_players');
	});

	it('says how a player is named and who is left out', () => {
		show([player()]);
		expect(
			playersSection().getByText(/Players who signed in here are listed under their main character/)
		).toHaveTextContent(
			'the one they picked, else their highest score. Players who made their profile private are left out.'
		);
	});

	it('tells a member with a private profile why they are missing', () => {
		show([player()], { signedIn: true, viewerPrivate: true });
		const section = playersSection();
		expect(section.queryByRole('button', { name: 'Sign in with Battle.net' })).toBeNull();
		expect(
			section.getByText(
				'Your profile is private, so your characters in this guild are not listed here.'
			)
		).toBeInTheDocument();
		expect(section.getByRole('link', { name: 'Profile settings' })).toHaveAttribute(
			'href',
			'/profile#public-profile'
		);
	});

	it('asks nothing of a signed-in player who is not in the guild', () => {
		show([player()], { signedIn: true });
		const section = playersSection();
		expect(section.queryByRole('button', { name: 'Sign in with Battle.net' })).toBeNull();
		expect(section.queryByRole('link', { name: 'Profile settings' })).toBeNull();
		expect(section.queryByText(/In this guild\?/)).toBeNull();
	});

	it('marks the viewer’s own row and asks them nothing', () => {
		show([player({ you: true }), windrunner], { signedIn: true });
		const section = playersSection();
		expect(rowOf(section, /^Thrall/).getByText('you')).toBeInTheDocument();
		expect(rowOf(section, /^Sylvanas/).queryByText('you')).toBeNull();
		expect(section.queryByRole('link', { name: 'Profile settings' })).toBeNull();
		expect(section.queryByText(/In this guild\?/)).toBeNull();
	});
});

describe('the guild page, small gains and dates', () => {
	/** The page data with this leaderboard, every gainer also in "Who pushed most". */
	function withGains(leaderboard: LeaderboardEntry[]) {
		return {
			...pageData([]),
			view: { ...view, leaderboard, gainers: leaderboard.filter((e) => e.weekGain !== null) }
		} as never;
	}

	it('leaves out a gain under half a point instead of showing "+0"', () => {
		render(Page, {
			props: { data: withGains([entry('Thrall', 3250, 12.4), entry('Jaina', 2900, 0.3)]) }
		});
		const week = within(
			screen.getByRole('heading', { name: 'Who pushed most this week' }).closest('section')!
		);
		expect(week.getByRole('link', { name: 'Thrall' })).toBeInTheDocument();
		expect(week.queryByRole('link', { name: 'Jaina' })).toBeNull();
		expect(week.queryByText('+0')).toBeNull();

		const jaina = rowOf(board(), /^Jaina/).getAllByRole('cell');
		expect(jaina.map((cell) => cell.textContent?.trim())).not.toContain('+0');
		expect(jaina.at(-2)).toHaveTextContent('—');
	});

	it('says there is no gain yet when every gain is under half a point', () => {
		render(Page, { props: { data: withGains([entry('Jaina', 2900, 0.4)]) } });
		expect(screen.getByText(/No score gained yet this week/)).toBeInTheDocument();
	});

	it('shows a player who gained under half a point with no gain', () => {
		render(Page, {
			props: {
				data: {
					...(withGains([entry('Thrall', 3250, 0.2), entry('Jaina', 2900, 0.1)]) as object),
					players: [player()]
				} as never
			}
		});
		const cells = rowOf(playersSection(), /^Thrall/)
			.getAllByRole('cell')
			.map((cell) => cell.textContent?.trim());
		expect(cells.at(-1)).toBe('—');
	});

	it('writes the reset day in British English and the region time zone, so it is the same on the server and in any browser', () => {
		// The EU reset on Wednesday 04:00 UTC is still Tuesday in America. The
		// test runner's time zone can't be changed from here, so the options are
		// checked: every day the page writes is in the region's fixed zone.
		const dates = vi.spyOn(Date.prototype, 'toLocaleDateString');
		render(Page, {
			props: {
				data: {
					...pageData([]),
					view: {
						...view,
						leaderboard: [
							{ ...entry('Jaina', 2900, 30), gainSince: new Date('2026-12-03T20:30:00Z') }
						]
					}
				} as never
			}
		});
		expect(screen.getByText(/Since\s+the reset on\s+Wed 2 Dec/)).toBeInTheDocument();
		expect(screen.getByText('since Thu')).toBeInTheDocument();
		const weekdays = dates.mock.calls.filter(([, options]) => options?.weekday);
		expect(weekdays.length).toBeGreaterThanOrEqual(2);
		for (const [locale, options] of weekdays) {
			expect(locale).toBe('en-GB');
			expect(options?.timeZone).toBe('Europe/Paris');
		}
	});

	it('writes a KR reset on the Thursday its players know, not the Wednesday it is in UTC', () => {
		// KR resets at 23:00 UTC on Wednesday, 08:00 on Thursday in Seoul.
		render(Page, {
			props: {
				data: {
					...pageData([]),
					key: { region: 'kr', realm: 'azshara', slug: 'pugs-anonymous' },
					weekStart: new Date('2026-12-02T23:00:00Z'),
					view: {
						...view,
						leaderboard: [
							{ ...entry('Jaina', 2900, 30), gainSince: new Date('2026-12-03T23:30:00Z') }
						]
					}
				} as never
			}
		});
		expect(screen.getByText(/Since\s+the reset on\s+Thu 3 Dec/)).toBeInTheDocument();
		expect(screen.getByText('since Fri')).toBeInTheDocument();
	});
});

describe('the guild page, with nobody at max level', () => {
	it('says so instead of counting "0 of 0" members', () => {
		render(Page, {
			props: {
				data: {
					...pageData([]),
					view: {
						...view,
						maxLevelCount: 0,
						checkedCount: 0,
						pendingCount: 0,
						leaderboard: [],
						gainers: []
					}
				} as never
			}
		});
		expect(screen.queryByText(/0 of 0/)).toBeNull();
		expect(screen.getAllByText('No member is at max level yet.')).toHaveLength(2);
		expect(screen.queryByText(/No max-level member has a Mythic\+ score yet/)).toBeNull();
	});
});
