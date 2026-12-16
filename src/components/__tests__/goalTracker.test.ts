import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/svelte';
import { writable } from 'svelte/store';
import { page } from '$app/state';
import { toast } from 'svelte-sonner';
import type { ScoreGoal } from '$lib/db/scoreGoals';

const roster = writable({
	characters: [],
	hasScope: true,
	hasAccount: true,
	stale: false,
	loaded: true
});

vi.mock('$lib/data/myWowCharacters', () => ({
	myWowCharacters: { subscribe: (fn: (v: unknown) => void) => roster.subscribe(fn), init: vi.fn() }
}));
vi.mock('svelte-sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
vi.mock('$lib/analytics/client', () => ({ track: vi.fn() }));
vi.mock('$lib/clientLog', () => ({ logClientError: vi.fn() }));

import GoalTracker from '../calculator/goalTracker.svelte';
import { activeCharacter } from '$lib/stores/calculator';

function goal(id: number, targetScore: number, currentScore: number): ScoreGoal {
	return {
		id,
		characterName: 'testchar',
		realm: 'test-realm',
		region: 'us',
		className: null,
		targetScore,
		startScore: 1000,
		currentScore,
		history: [],
		week: null
	} as unknown as ScoreGoal;
}

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status }) as Response;
}

describe('GoalTracker', () => {
	const pageMock = page as unknown as { data: Record<string, unknown> };

	beforeEach(() => {
		pageMock.data = { session: { user: { id: 'user-1' } } };
		activeCharacter.set({ characterName: 'testchar', region: 'us', realm: 'test-realm' });
		vi.mocked(toast.success).mockClear();
	});

	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
		activeCharacter.set(null);
		pageMock.data = {};
	});

	it('says the saved target in the toast, not null', async () => {
		const posted: unknown[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(async (input: unknown, init?: RequestInit) => {
				const url = String(input);
				if (url.startsWith('/api/score-goals') && init?.method === 'POST') {
					posted.push(JSON.parse(String(init.body)));
					return json({ goals: [goal(1, 2501, 1500)] });
				}
				if (url.startsWith('/api/score-goals')) return json({ goals: [] });
				return json({ runs: [] });
			})
		);
		render(GoalTracker, { props: { initialGoals: [] } });

		await fireEvent.input(screen.getByPlaceholderText('e.g. 3000'), {
			target: { value: '2500.5' }
		});
		await fireEvent.click(screen.getByRole('button', { name: /Track goal/ }));

		await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Tracking Testchar to 2501.'));
		expect(posted).toEqual([expect.objectContaining({ targetScore: 2501 })]);
	});

	it('explains why a target above the cap cannot be saved', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => json({ goals: [] }))
		);
		render(GoalTracker, { props: { initialGoals: [] } });

		await fireEvent.input(screen.getByPlaceholderText('e.g. 3000'), {
			target: { value: '6000' }
		});
		expect(screen.getByText('Targets go up to 5000.')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: /Track goal/ })).toBeDisabled();
	});

	it('writes the week dates in British order, in UTC', async () => {
		const withWeek = {
			...goal(1, 3000, 1600),
			week: { gain: 100, since: '2026-12-01T23:30:00.000Z' }
		} as ScoreGoal;
		vi.stubGlobal(
			'fetch',
			vi.fn(async (input: unknown) =>
				String(input).startsWith('/api/score-goals')
					? json({ goals: [withWeek] })
					: json({ runs: [] })
			)
		);
		render(GoalTracker, { props: { initialGoals: [withWeek] } });
		// The same text on the server and in any browser, whatever its locale.
		expect(await screen.findByText('+100 since 1 Dec')).toBeInTheDocument();
	});

	it('fetches runs once per character and plans from the newest score', async () => {
		let releaseRuns: (r: Response) => void = () => {};
		const runsFetch = vi.fn(() => new Promise<Response>((resolve) => (releaseRuns = resolve)));
		vi.stubGlobal(
			'fetch',
			vi.fn(async (input: unknown) => {
				const url = String(input);
				// The refresh finds the score moved from 1500 to 2900.
				if (url.startsWith('/api/score-goals')) return json({ goals: [goal(1, 3000, 2900)] });
				return runsFetch();
			})
		);
		render(GoalTracker, { props: { initialGoals: [goal(1, 3000, 1500)] } });

		await waitFor(() => expect(runsFetch).toHaveBeenCalledTimes(1));
		// Let the refresh land before the runs answer.
		await new Promise((r) => setTimeout(r, 0));
		releaseRuns(json({ runs: [] }));

		await waitFor(() => expect(screen.getByText('100 to go')).toBeInTheDocument());
		await waitFor(() => expect(screen.queryByText('Loading runs…')).not.toBeInTheDocument());
		expect(runsFetch).toHaveBeenCalledTimes(1);
	});
});
