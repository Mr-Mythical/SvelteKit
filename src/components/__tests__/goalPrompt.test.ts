import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { page } from '$app/state';
import type { ScoreGoal } from '$lib/db/scoreGoals';

const auth = vi.hoisted(() => ({ signIn: vi.fn() }));
vi.mock('@auth/sveltekit/client', () => auth);
vi.mock('svelte-sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('$lib/analytics/client', () => ({ track: vi.fn() }));
vi.mock('$lib/clientLog', () => ({ logClientError: vi.fn() }));

import GoalPrompt from '../calculator/goalPrompt.svelte';

const character = {
	characterName: 'Testchar',
	region: 'us',
	realm: 'test-realm',
	className: 'Mage'
};
const goalAt = (targetScore: number) =>
	({
		id: 1,
		characterName: 'testchar',
		region: 'us',
		realm: 'test-realm',
		targetScore
	}) as ScoreGoal;

const pageMock = page as unknown as { data: Record<string, unknown> };

function show(props: Partial<{ score: number; target: number; goals: ScoreGoal[] }> = {}) {
	const onSave = vi.fn(async () => true);
	render(GoalPrompt, {
		props: { character, score: 2912, target: undefined, goals: [], onSave, ...props }
	});
	return onSave;
}

beforeEach(() => {
	pageMock.data = { session: { user: { id: 'user-1' } } };
	sessionStorage.clear();
	auth.signIn.mockReset();
	window.history.replaceState(null, '', '/rating-calculator');
});

afterEach(() => {
	cleanup();
	pageMock.data = {};
});

describe('the goal offered after an import', () => {
	it('is the next hundred, saved with one click', async () => {
		const onSave = show();
		await fireEvent.click(screen.getByRole('button', { name: 'Track 3000 as my goal' }));
		expect(onSave).toHaveBeenCalledWith(character, 3000);
	});

	it('is the typed target when that is above the character’s score', () => {
		show({ target: 3250 });
		expect(screen.getByRole('button', { name: 'Track 3250 as my goal' })).toBeInTheDocument();
		cleanup();
		show({ target: 2000 });
		expect(screen.getByRole('button', { name: 'Track 3000 as my goal' })).toBeInTheDocument();
	});

	it('shows a saved goal, and offers a change only for another typed target', () => {
		show({ goals: [goalAt(3200)] });
		expect(screen.getByText('3200')).toBeInTheDocument();
		expect(screen.queryByRole('button')).not.toBeInTheDocument();
		cleanup();
		show({ goals: [goalAt(3200)], target: 3400 });
		expect(screen.getByRole('button', { name: 'Change goal to 3400' })).toBeInTheDocument();
	});

	it('offers the next goal once one is reached', () => {
		show({ goals: [goalAt(2900)] });
		expect(screen.getByText(/Reached the goal of/)).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Change goal to 3000' })).toBeInTheDocument();
	});

	it('is nothing past the highest goal', () => {
		show({ score: 5000 });
		expect(screen.queryByRole('button')).not.toBeInTheDocument();
	});
});

describe('signed out', () => {
	it('signs in, returns to the character and offers the same target', async () => {
		pageMock.data = {};
		// A typed target has taken the character out of the address.
		window.history.replaceState(null, '', '/rating-calculator?score=3250&runs=x&m=team');
		const onSave = show({ target: 3250 });
		await fireEvent.click(screen.getByRole('button', { name: 'Track 3250 as my goal' }));
		expect(onSave).not.toHaveBeenCalled();
		const back = new URL(auth.signIn.mock.calls[0][1].redirectTo);
		expect(Object.fromEntries(back.searchParams)).toEqual({
			m: 'team',
			char: 'Testchar',
			region: 'us',
			realm: 'test-realm'
		});

		cleanup();
		pageMock.data = { session: { user: { id: 'user-1' } } };
		show();
		await waitFor(() =>
			expect(screen.getByRole('button', { name: 'Track 3250 as my goal' })).toBeInTheDocument()
		);
		// Used once: a later visit starts from the character's score again.
		cleanup();
		show();
		expect(screen.getByRole('button', { name: 'Track 3000 as my goal' })).toBeInTheDocument();
	});
});
