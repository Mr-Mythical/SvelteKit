import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { enhance } from '$app/forms';
import { toast } from 'svelte-sonner';
import { dungeonRows } from '$lib/calculations/characterProfile';

vi.mock('$app/forms', () => ({
	enhance: vi.fn(),
	// The tests answer with the action result as plain JSON.
	deserialize: (text: string) => JSON.parse(text)
}));
vi.mock('svelte-sonner', async (importOriginal) => ({
	...(await importOriginal<object>()),
	toast: { success: vi.fn(), error: vi.fn() }
}));

import Page from '../+page.svelte';

type Submit = () => (opts: {
	result: { type: string; status?: number; data?: Record<string, unknown> };
	update: (opts?: { reset?: boolean; navigate?: boolean }) => Promise<void>;
}) => Promise<void>;

/** The enhance callback of each form, by its action. */
const submits = new Map<string, Submit>();

const FIRST_DUNGEON = dungeonRows([])[0].dungeon;

function profileData(
	name: string,
	changes: {
		score?: number;
		history?: { weekStart: string; score: number }[];
		runs?: unknown[];
		refreshDue?: boolean;
		week?: { gain: number; since: string; fromReset: boolean } | null;
		mythicPlusUnavailable?: boolean;
		viewer?: Record<string, unknown>;
		title?: Record<string, unknown> | null;
	} = {}
) {
	return {
		pending: null,
		profile: {
			key: { region: 'eu', realm: 'tarren-mill', name: name.toLowerCase() },
			data: {
				armory: {
					name,
					realm: 'Tarren Mill',
					characterClass: 'Mage',
					activeSpec: 'Frost',
					guild: null,
					equipped: [],
					equippedItemLevel: 700
				},
				score: changes.score ?? 2950,
				runs: changes.runs ?? [],
				hasMythicPlus: !changes.mythicPlusUnavailable,
				...(changes.mythicPlusUnavailable ? { mythicPlusUnavailable: true } : {}),
				raids: null,
				ranks: null
			},
			history: changes.history ?? [],
			week: changes.week ?? null,
			fetchedAt: new Date().toISOString(),
			refreshDue: changes.refreshDue ?? false,
			// The server marks a failed Mythic+ lookup with no stored copy as stale too.
			stale: changes.mythicPlusUnavailable ?? false
		},
		raids: [],
		viewer: {
			signedIn: true,
			owner: false,
			hidden: false,
			goal: { id: 1, targetScore: 3000 },
			discord: { linked: false, reminders: false },
			alts: [],
			...changes.viewer
		},
		community: { playedWith: [] },
		title: changes.title ?? null,
		supporter: false,
		account: null,
		refreshAfterMs: 5 * 60_000
	};
}

const show = (data: ReturnType<typeof profileData>) =>
	render(Page, { props: { data: data as never, form: null as never } });
const goalBox = () => screen.getByRole('spinbutton', { name: 'Target score' }) as HTMLInputElement;

beforeEach(() => {
	submits.clear();
	vi.mocked(enhance).mockImplementation(((form: HTMLFormElement, submit: Submit) => {
		submits.set(form.getAttribute('action') ?? '', submit);
		return { destroy: () => {} };
	}) as never);
	vi.mocked(fetch).mockRejectedValue(new Error('no network in tests'));
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
	document.head.innerHTML = '';
});

describe('the score goal on a character page', () => {
	it('says a removed goal was removed, and a saved one was saved', async () => {
		show(profileData('Aldwyn'));
		const update = vi.fn(async () => {});
		const handle = submits.get('?/setGoal')!();

		await handle({ result: { type: 'success', data: { goalRemoved: true } }, update });
		// Without this, an address with a query loses it and the page jumps to the top.
		expect(update).toHaveBeenCalledWith({ reset: false, navigate: false });
		expect(toast.success).toHaveBeenLastCalledWith('Goal removed.');

		await handle({ result: { type: 'success', data: { goalSaved: 3100 } }, update });
		expect(toast.success).toHaveBeenLastCalledWith('Goal saved.');
	});

	it('keeps the page when the request fails, and says so', async () => {
		show(profileData('Aldwyn'));
		const update = vi.fn(async () => {});
		await submits.get('?/setGoal')!()({ result: { type: 'error' }, update });
		expect(update).not.toHaveBeenCalled();
		expect(toast.error).toHaveBeenCalledWith("That didn't go through. Try again in a minute.");
	});

	it('removes a goal without checking the target box', () => {
		show(profileData('Aldwyn'));
		expect(screen.getByRole('button', { name: 'Remove' })).toHaveAttribute('formnovalidate');
	});

	it('takes the same targets as the calculator', () => {
		show(profileData('Aldwyn'));
		expect(goalBox()).toHaveAttribute('min', '1');
		expect(goalBox()).toHaveAttribute('max', '5000');
	});

	it('leaves an emptied target box empty while the player types', async () => {
		show(profileData('Aldwyn'));
		await fireEvent.input(goalBox(), { target: { value: '' } });
		expect(goalBox().value).toBe('');
	});

	it('says the goals could not be loaded, and offers nothing to change, when they are unknown', () => {
		show(profileData('Aldwyn', { viewer: { goal: null, goalUnknown: true } }));
		expect(screen.getByText('Could not load your goals right now.')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Track goal' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Change' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
		expect(screen.queryByRole('spinbutton', { name: 'Target score' })).toBeNull();
	});

	it('offers to track a goal when there is none', () => {
		show(profileData('Aldwyn', { viewer: { goal: null } }));
		expect(screen.getByRole('button', { name: 'Track goal' })).toBeInTheDocument();
		expect(screen.queryByText('Could not load your goals right now.')).toBeNull();
	});

	it('judges a goal on the raw score, as the saved goal, Discord and the dashboard do', () => {
		// 2999.6 shows as 3000 in the header but has not reached a goal of 3000.
		show(profileData('Aldwyn', { score: 2999.6 }));
		expect(screen.getByText(/· 1 to go/)).toBeInTheDocument();
		expect(screen.queryByText(/· reached/)).toBeNull();
	});

	it('says a goal is reached once the raw score gets there', () => {
		show(profileData('Aldwyn', { score: 3000 }));
		expect(screen.getByText(/· reached/)).toBeInTheDocument();
		expect(screen.queryByText(/to go/)).toBeNull();
	});
});

describe('the Discord row of a character page', () => {
	it('asks a visitor with no link to run /link', () => {
		show(profileData('Aldwyn'));
		expect(screen.getByText(/Get your goals in a weekly Discord message/)).toBeInTheDocument();
	});

	it('says the link could not be loaded, rather than asking to link, when it is unknown', () => {
		show(profileData('Aldwyn', { viewer: { discord: null } }));
		expect(screen.getByText('Could not load your Discord link right now.')).toBeInTheDocument();
		expect(screen.queryByText(/Get your goals in a weekly Discord message/)).toBeNull();
	});
});

describe('a character page whose Mythic+ score Battle.net did not return', () => {
	it('says the score is missing, not that there are no runs or a saved copy', () => {
		show(profileData('Aldwyn', { mythicPlusUnavailable: true }));
		expect(
			screen.getByText(
				/Battle\.net did not return the Mythic\+ score just now\. Refresh in a minute\./
			)
		).toBeInTheDocument();
		expect(
			screen.getByText(/· Battle\.net did not return the Mythic\+ score just now$/)
		).toBeInTheDocument();
		expect(screen.queryByText(/No Mythic\+ runs this season yet/)).toBeNull();
		expect(screen.queryByText(/last saved copy/)).toBeNull();
	});

	it('lets Refresh ask again at once, as nothing was saved', () => {
		show(profileData('Aldwyn', { mythicPlusUnavailable: true }));
		expect(screen.getByRole('button', { name: /Refresh/ })).toBeEnabled();
	});

	it('still says there are no runs when Battle.net answered that', () => {
		const data = profileData('Aldwyn');
		data.profile.data.hasMythicPlus = false;
		show(data);
		expect(screen.getByText(/No Mythic\+ runs this season yet/)).toBeInTheDocument();
	});
});

describe('the week line in a character page header', () => {
	const since = new Date(Date.UTC(2026, 11, 2, 9)).toISOString();

	it('writes the gain whole, with the date in the site’s British order', () => {
		show(profileData('Aldwyn', { week: { gain: 12.6, since, fromReset: false } }));
		expect(screen.getByText(/\+13\s+since Wed 2 Dec/)).toBeInTheDocument();
	});

	it('writes a loss with its sign', () => {
		show(profileData('Aldwyn', { week: { gain: -4.4, since, fromReset: true } }));
		expect(screen.getByText(/-4\s+this week/)).toHaveClass('week--down');
	});

	it.each([0, 0.4, -0.4])('leaves the line out for a gain of %s, which would read 0', (gain) => {
		show(profileData('Aldwyn', { week: { gain, since, fromReset: true } }));
		expect(screen.queryByText(/this week/)).toBeNull();
	});
});

describe('the title line of a character page', () => {
	const title = {
		cutoff: 3400.5,
		inRange: false,
		projected: null,
		projectedAt: '',
		toSeasonEnd: false
	};

	it('rounds a gap under one up, never saying 0 below while not in range', () => {
		show(profileData('Aldwyn', { title: { ...title, gap: 0.3, projectedGap: null } }));
		expect(screen.getByText(/below the season title cutoff/)).toHaveTextContent(/^1 below/);
	});

	it('rounds the gaps up', () => {
		show(profileData('Aldwyn', { title: { ...title, gap: 120.2, projectedGap: 40.1 } }));
		const line = screen.getByText(/below the season title cutoff/);
		expect(line).toHaveTextContent(/^121 below/);
		expect(line).toHaveTextContent(/about 41 below where it is heading\./);
	});

	it('says the score is above where the cutoff is heading when the projected gap is 0', () => {
		show(profileData('Aldwyn', { title: { ...title, gap: 5, projectedGap: 0 } }));
		const line = screen.getByText(/below the season title cutoff/);
		expect(line).toHaveTextContent(/but above where it is heading\./);
		expect(line).not.toHaveTextContent(/about \d+ below where/);
	});
});

describe('moving from one character page to another', () => {
	it('starts the next page afresh, without what was typed on the last', async () => {
		const { rerender } = show(profileData('Aldwyn'));
		await fireEvent.input(goalBox(), { target: { value: '4200' } });
		expect(goalBox().value).toBe('4200');

		await rerender({ data: profileData('Brisa') as never, form: null as never });
		expect(screen.getByRole('heading', { level: 1, name: 'Brisa' })).toBeInTheDocument();
		// Brisa's own goal, not the number typed on Aldwyn's page.
		expect(goalBox().value).toBe('3000');
	});

	it('keeps what was typed when the same character reloads', async () => {
		const { rerender } = show(profileData('Aldwyn'));
		await fireEvent.input(goalBox(), { target: { value: '4200' } });
		await rerender({ data: profileData('Aldwyn', { score: 2960 }) as never, form: null as never });
		expect(goalBox().value).toBe('4200');
	});
});

describe('the Mythic+ section of a character page', () => {
	it('works out the weekly pace from the weeks that passed, not the weeks stored', () => {
		// Looked up in week 1, then weeks 6 and 7: six weeks passed.
		const week = (n: number) => new Date(Date.UTC(2026, 9, 6 + (n - 1) * 7)).toISOString();
		show(
			profileData('Aldwyn', {
				score: 2600,
				history: [
					{ weekStart: week(1), score: 2000 },
					{ weekStart: week(6), score: 2500 },
					{ weekStart: week(7), score: 2600 }
				]
			})
		);
		expect(screen.getByText(/\+100 a week on average/)).toBeInTheDocument();
	});

	it('gives no pace under half a point a week, which would read +0', () => {
		const week = (n: number) => new Date(Date.UTC(2026, 9, 6 + (n - 1) * 7)).toISOString();
		show(
			profileData('Aldwyn', {
				score: 2000.8,
				history: [
					{ weekStart: week(1), score: 2000 },
					{ weekStart: week(3), score: 2000.8 }
				]
			})
		);
		expect(screen.queryByText(/a week on average/)).toBeNull();
	});

	it('gives the chest count as text, not as a label on a plain span', () => {
		show(
			profileData('Aldwyn', {
				runs: [{ dungeon: FIRST_DUNGEON, mythic_level: 12, num_keystone_upgrades: 2, score: 300 }]
			})
		);
		const stars = screen.getByText('★★');
		expect(stars).toHaveAttribute('aria-hidden', 'true');
		expect(stars).not.toHaveAttribute('aria-label');
		expect(screen.getByText(', 2 chests')).toHaveClass('sr-only');
	});
});

describe('the toolbar of a character page', () => {
	it('says when Refresh opens again, from the page’s own limit', () => {
		show(profileData('Aldwyn'));
		expect(screen.getByRole('button', { name: /Refresh/ })).toBeDisabled();
		expect(
			screen.getByText(/can be refreshed again 5 minutes after an update/)
		).toBeInTheDocument();
	});

	it('says the character is gone, not that Battle.net failed, when its fetch finds none', async () => {
		const gone = 'No character by that name on that realm.';
		vi.mocked(fetch).mockResolvedValue(
			new Response(JSON.stringify({ type: 'failure', status: 404, data: { message: gone } }))
		);
		show(profileData('Aldwyn', { refreshDue: true }));
		expect(await screen.findByText(/This is the last saved copy\./)).toHaveTextContent(gone);
		expect(screen.queryByText(/Battle\.net did not respond/)).toBeNull();
	});

	it('blames Battle.net when the fetch fails', async () => {
		vi.mocked(fetch).mockResolvedValue(
			new Response(JSON.stringify({ type: 'failure', status: 503, data: { message: 'down' } }))
		);
		show(profileData('Aldwyn', { refreshDue: true }));
		expect(await screen.findByText(/Battle\.net did not respond/)).toBeInTheDocument();
	});

	it('keeps the page when a refresh gets no answer', async () => {
		show(profileData('Aldwyn'));
		const update = vi.fn(async () => {});
		await submits.get('?/refresh')!()({ result: { type: 'error' }, update });
		expect(update).not.toHaveBeenCalled();
		expect(toast.error).toHaveBeenCalledWith('Could not refresh. Try again shortly.');
	});
});

describe('the short page a crawler gets', () => {
	const pending = {
		pending: {
			key: { region: 'eu', realm: 'tarren-mill', name: 'aldwyn' },
			displayName: 'Aldwyn',
			className: 'Mage',
			specName: 'Frost',
			level: 90,
			score: 2412.5,
			realmName: 'Tarren Mill',
			gradientScores: null
		}
	};

	it('shows the score rounded, like the full page', () => {
		render(Page, { props: { data: pending as never, form: null as never } });
		expect(screen.getByText('2,413')).toBeInTheDocument();
		expect(screen.queryByText('2,412.5')).toBeNull();
	});

	it('has the same title as the full page', () => {
		render(Page, { props: { data: pending as never, form: null as never } });
		expect(document.title).toBe('Aldwyn (Tarren Mill EU) Mythic+ Score | Mr. Mythical');
	});
});
