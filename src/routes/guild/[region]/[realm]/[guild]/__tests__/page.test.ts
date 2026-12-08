import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { page } from '$app/state';
import { signIn } from '@auth/sveltekit/client';
import { gradientBar } from '$lib/calculations/gradient';
import { gradientShape, points } from '$lib/calculations/gradientView';
import type { GuildPlayer, GuildPlayerCharacter } from '$lib/calculations/guildPlayers';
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

function character(
	name: string,
	score: number | null,
	realm = 'tarren-mill'
): GuildPlayerCharacter {
	return { key: key(name, realm), name, className: 'Mage', href: href(name, realm), score };
}

function player(overrides: Partial<GuildPlayer> = {}): GuildPlayer {
	const here = overrides.here ?? [character('Thrall', 3250), character('Jaina', 2900)];
	return {
		battletag: 'Thrall#1234',
		href: '/profile/Thrall-1234',
		scores: [3250, 2900, 2881],
		characters: 4,
		here,
		main: here[0],
		supporter: false,
		you: false,
		...overrides
	};
}

const windrunner = player({
	battletag: 'Windrunner#2222',
	href: '/profile/Windrunner-2222',
	scores: [2400, 2300],
	characters: 2,
	here: [character('Sylvanas', 2400), character('Nathanos', 2300)],
	main: null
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
});

describe('the guild leaderboard, with players', () => {
	it('shows the gradient of a member whose player has a public profile', () => {
		show([player()]);
		expect(board().getByRole('columnheader', { name: 'Gradient' })).toBeInTheDocument();

		// Thrall and Jaina are one player's: each carries that player's gradient and opens the profile.
		const label = `Thrall#1234: gradient score ${gradientOf([3250, 2900, 2881])} of 100`;
		for (const name of [/^Thrall/, /^Jaina/]) {
			const links = rowOf(board(), name).getAllByRole('link', { name: label });
			expect(links.length).toBeGreaterThan(0);
			for (const link of links) expect(link).toHaveAttribute('href', '/profile/Thrall-1234');
		}
		expect(rowOf(board(), /^Zoltan/).queryByRole('link', { name: /gradient/ })).toBeNull();
		expect(board().getByText(/A gradient bar marks a member/)).toBeInTheDocument();
	});

	it('has no gradient column when no member has a public profile', () => {
		show([]);
		expect(board().queryByRole('columnheader', { name: 'Gradient' })).toBeNull();
		expect(board().queryByRole('link', { name: /gradient/ })).toBeNull();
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
	it('lists them, best gradient first, with their characters here and the account’s figures', () => {
		// Given in the order the server sends: most characters here first.
		show([windrunner, player({ supporter: true })]);
		const section = playersSection();
		expect(section.getByText('2 players with a public profile')).toBeInTheDocument();

		const tags = section.getAllByRole('rowheader').map((cell) => cell.querySelector('.tag'));
		expect(tags.map((tag) => tag?.textContent)).toEqual(['Thrall#1234', 'Windrunner#2222']);
		expect(tags[0]).toHaveAttribute('href', '/profile/Thrall-1234');

		const first = rowOf(section, /^Thrall#1234/);
		expect(first.getByRole('link', { name: 'Thrall' })).toHaveAttribute('href', href('Thrall'));
		expect(first.getByRole('link', { name: 'Jaina' })).toHaveAttribute('href', href('Jaina'));
		expect(first.getByText('main')).toBeInTheDocument();
		expect(first.getByText('Supporter')).toBeInTheDocument();
		expect(first.getByText(gradientOf([3250, 2900, 2881]))).toBeInTheDocument();
		// Four characters on the account, the highest at 3,250; their two here gained 120 and 30.4.
		const cells = first.getAllByRole('cell').map((cell) => cell.textContent?.trim());
		expect(cells.slice(-3)).toEqual(['4', '3,250', '+150']);

		const second = rowOf(section, /^Windrunner#2222/);
		expect(second.queryByText('main')).toBeNull();
		expect(second.queryByText('Supporter')).toBeNull();
		expect(
			second
				.getAllByRole('cell')
				.map((cell) => cell.textContent?.trim())
				.slice(-3)
		).toEqual(['2', '2,400', '+15']);
	});

	it('names a main that is in another guild', () => {
		show([player({ main: character('Velen', 2881, 'draenor') })]);
		const row = rowOf(playersSection(), /^Thrall#1234/);
		expect(row.getByRole('link', { name: 'Velen' })).toHaveAttribute(
			'href',
			href('Velen', 'draenor')
		);
		expect(row.getByText(/^main/)).toBeInTheDocument();
	});

	it('names six of a player’s characters and links the rest', () => {
		const here = Array.from({ length: 8 }, (_, i) => character(`Alt${i}`, 3000 - i * 100));
		show([player({ here, main: null, scores: here.map((c) => c.score ?? 0), characters: 8 })]);
		const row = rowOf(playersSection(), /^Thrall#1234/);
		expect(row.getByRole('link', { name: 'Alt5' })).toBeInTheDocument();
		expect(row.queryByRole('link', { name: 'Alt6' })).toBeNull();
		expect(row.getByRole('link', { name: '2 more' })).toHaveAttribute(
			'href',
			'/profile/Thrall-1234'
		);
	});

	it('shows a player without scores with an empty bar and no figures', () => {
		// Khadgar has no score, so the leaderboard does not list it and it gained nothing.
		show([player({ scores: [], here: [character('Khadgar', null)], main: null, characters: 1 })]);
		const row = rowOf(playersSection(), /^Thrall#1234/);
		expect(row.getByText('0.0')).toBeInTheDocument();
		const cells = row.getAllByRole('cell').map((cell) => cell.textContent?.trim());
		expect(cells.slice(-3)).toEqual(['1', '—', '—']);
	});

	it('shows 25 players until asked for all of them', async () => {
		const many = Array.from({ length: 30 }, (_, i) =>
			player({
				battletag: `Player${i}#1000`,
				href: `/profile/Player${i}-1000`,
				scores: [3000 - i * 10],
				here: [character(`Alt${i}`, 3000 - i * 10)],
				main: null
			})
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
		const tags = section.getAllByRole('rowheader').map((cell) => cell.querySelector('.tag'));
		expect(tags.map((tag) => tag?.textContent)).toEqual(['Windrunner#2222', 'Thrall#1234']);
		expect(rowOf(section, /^Thrall#1234/).getAllByRole('cell')[1]).toHaveTextContent('—');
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
				'In this guild? Sign in with Battle.net and you are listed here with your gradient. Your profile is public unless you make it private.'
			)
		).toBeInTheDocument();
		await fireEvent.click(section.getByRole('button', { name: 'Sign in with Battle.net' }));
		expect(signIn).toHaveBeenCalledWith('battlenet');
		expect(track).toHaveBeenCalledWith('sign_in_click', 'guild_players');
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
		expect(rowOf(section, /^Thrall#1234/).getByText('you')).toBeInTheDocument();
		expect(rowOf(section, /^Windrunner#2222/).queryByText('you')).toBeNull();
		expect(section.queryByRole('link', { name: 'Profile settings' })).toBeNull();
		expect(section.queryByText(/In this guild\?/)).toBeNull();
	});
});
