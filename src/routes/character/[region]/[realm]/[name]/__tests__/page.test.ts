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
	update: () => Promise<void>;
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
				hasMythicPlus: true,
				raids: null,
				ranks: null
			},
			history: changes.history ?? [],
			week: null,
			fetchedAt: new Date().toISOString(),
			refreshDue: changes.refreshDue ?? false,
			stale: false
		},
		raids: [],
		viewer: {
			signedIn: true,
			owner: false,
			hidden: false,
			goal: { id: 1, targetScore: 3000 },
			discord: null,
			alts: []
		},
		community: { playedWith: [] },
		title: null,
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

	it('counts what is left from the score the header shows', () => {
		// 2999.6 shows as 3000, so a goal of 3000 is reached.
		show(profileData('Aldwyn', { score: 2999.6 }));
		expect(screen.getByText(/· reached/)).toBeInTheDocument();
		expect(screen.queryByText(/to go/)).toBeNull();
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
