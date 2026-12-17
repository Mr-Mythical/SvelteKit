import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { page } from '$app/state';
import { afterNavigate, replaceState } from '$app/navigation';
import { toast } from 'svelte-sonner';
import type { FetchRunsResult, FetchWowSummaryResult } from '$lib/data/characterData';

vi.mock('svelte-sonner', () => ({
	toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() }
}));
vi.mock('$lib/analytics/client', () => ({ track: vi.fn() }));
vi.mock('$lib/clientLog', () => ({ logClientError: vi.fn() }));
vi.mock('$lib/data/currentState', () => ({
	currentState: { load: vi.fn(async () => null), save: vi.fn() }
}));
vi.mock('$lib/data/characterData', async (importOriginal) => {
	const original = await importOriginal<typeof import('$lib/data/characterData')>();
	return { ...original, fetchRuns: vi.fn(), fetchWowSummary: vi.fn() };
});

import KeystoneTable from '../calculator/keystoneTable.svelte';
import { track } from '$lib/analytics/client';
import { logClientError } from '$lib/clientLog';
import { currentState } from '$lib/data/currentState';
import { fetchRuns, fetchWowSummary } from '$lib/data/characterData';
import { activeCharacter, dungeonData, wowSummaryStore } from '$lib/stores/calculator';
import { Dungeons, dungeons } from '$lib/types/dungeons';
import { scoreFormula } from '$lib/calculations/keystoneCalculations';

type NavigateCallback = (nav: { to: { url: URL } | null; type: string }) => void;

function lastAfterNavigate(): NavigateCallback {
	const calls = vi.mocked(afterNavigate).mock.calls;
	return calls[calls.length - 1][0] as unknown as NavigateCallback;
}

function lastReplacedUrl(): URL {
	const calls = vi.mocked(replaceState).mock.calls;
	return new URL(String(calls[calls.length - 1][0]), 'http://localhost');
}

function deferred<T>() {
	let resolve: (value: T) => void = () => {};
	const promise = new Promise<T>((r) => (resolve = r));
	return { promise, resolve };
}

const summaryError: FetchWowSummaryResult<never> = { kind: 'error', status: 404 };

describe('KeystoneTable', () => {
	const pageMock = page as unknown as { url: URL; data: Record<string, unknown> };

	beforeEach(() => {
		dungeonData.set(new Dungeons());
		activeCharacter.set(null);
		wowSummaryStore.set(null);
		pageMock.url = new URL('http://localhost/rating-calculator');
		pageMock.data = {};
		window.history.replaceState(null, '', '/rating-calculator');
		vi.mocked(replaceState).mockClear();
		vi.mocked(afterNavigate).mockClear();
		vi.mocked(currentState.save).mockClear();
		vi.mocked(currentState.load).mockReset().mockResolvedValue(null);
		vi.mocked(fetchRuns).mockReset();
		vi.mocked(fetchWowSummary).mockReset().mockResolvedValue(summaryError);
		vi.mocked(toast.success).mockClear();
		vi.mocked(toast.error).mockClear();
		vi.mocked(toast.info).mockClear();
	});

	afterEach(() => {
		cleanup();
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('names each row control after its dungeon and marks only the picked star', async () => {
		dungeonData.update((d) => {
			d.runs[0] = { ...d.runs[0], mythic_level: 10, num_keystone_upgrades: 2, score: 327.5 };
			return d;
		});
		render(KeystoneTable);
		const first = dungeons[0].value;
		expect(screen.getByRole('button', { name: `Raise ${first} key level` })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: `Lower ${first} key level` })).toBeInTheDocument();
		const stars = screen.getByRole('group', { name: `${first} stars` });
		const buttons = stars.querySelectorAll('button');
		expect([...buttons].map((b) => b.getAttribute('aria-label'))).toEqual([
			'1 star',
			'2 stars',
			'3 stars'
		]);
		expect([...buttons].map((b) => b.getAttribute('aria-pressed'))).toEqual([
			'false',
			'true',
			'false'
		]);
	});

	it('names each dungeon picker by its row as well as its value', () => {
		render(KeystoneTable);
		const first = dungeons[0].value;
		const trigger = document.getElementById('dungeon-combobox-trigger-0');
		expect(trigger).toHaveAccessibleName(expect.stringMatching(/^Dungeon for row 1/));
		expect(trigger).toHaveAccessibleName(expect.stringContaining(first));
		expect(document.getElementById('dungeon-combobox-trigger-1')).toHaveAccessibleName(
			expect.stringMatching(/^Dungeon for row 2/)
		);
	});

	it('logs a failed summary lookup but not a character that does not exist', async () => {
		vi.mocked(logClientError).mockClear();
		vi.mocked(fetchRuns).mockResolvedValue({ kind: 'empty' });
		render(KeystoneTable);
		const load = (name: string) =>
			lastAfterNavigate()({
				to: {
					url: new URL(`http://localhost/rating-calculator?char=${name}&region=us&realm=test-realm`)
				},
				type: 'goto'
			});

		// The default summary answer is a 404: a typo, so nothing is logged.
		load('nosuchchar');
		await waitFor(() => expect(fetchRuns).toHaveBeenCalledTimes(1));
		await waitFor(() => expect(toast.error).toHaveBeenCalled());
		expect(logClientError).not.toHaveBeenCalledWith(
			'keystoneTable',
			'Failed to fetch WoW character summary',
			expect.anything()
		);

		vi.mocked(fetchWowSummary).mockResolvedValue({ kind: 'error', status: 502 });
		load('othertest');
		await waitFor(() =>
			expect(logClientError).toHaveBeenCalledWith(
				'keystoneTable',
				'Failed to fetch WoW character summary',
				502
			)
		);
	});

	it('says why a signed-in import was not kept in the recent list', async () => {
		const { recentCharacters } = await import('$lib/stores/recentCharacters');
		const add = vi
			.spyOn(recentCharacters, 'add')
			.mockResolvedValue({ status: 'rejected', message: 'Only endgame characters can be saved.' });
		const data = page.data as Record<string, unknown>;
		data.session = { user: { id: 'u1' } };
		vi.mocked(fetchRuns).mockResolvedValue({ kind: 'empty' });
		vi.mocked(fetchWowSummary).mockResolvedValue({
			kind: 'ok',
			summary: {
				name: 'Lowbie',
				media: { assets: [] },
				race: { name: 'Human' },
				active_spec: { name: 'Fire' },
				character_class: { name: 'Mage' },
				realm: { name: 'Test Realm' },
				guild: null
			}
		} as unknown as FetchWowSummaryResult<never>);
		try {
			render(KeystoneTable);
			lastAfterNavigate()({
				to: {
					url: new URL('http://localhost/rating-calculator?char=lowbie&region=us&realm=test-realm')
				},
				type: 'goto'
			});
			await waitFor(() => expect(add).toHaveBeenCalled());
			await waitFor(() =>
				expect(toast.info).toHaveBeenCalledWith('Only endgame characters can be saved.')
			);
		} finally {
			delete data.session;
			add.mockRestore();
		}
	});

	it('names the import button by its visible text', () => {
		wowSummaryStore.set({
			name: 'Testchar',
			media: { assets: [] },
			race: { name: 'Human' },
			active_spec: { name: 'Fire' },
			character_class: { name: 'Mage' },
			realm: { name: 'Test Realm' },
			guild: null
		} as never);
		render(KeystoneTable);
		expect(screen.getByRole('button', { name: 'Re-import character' })).toBeInTheDocument();
	});

	it('confirms a copied link with a toast and reports a failed copy the same way', async () => {
		const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error());
		vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
		render(KeystoneTable);
		const button = screen.getByRole('button', { name: 'Copy share link' });
		await fireEvent.click(button);
		await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Link copied.'));
		await fireEvent.click(button);
		await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not copy the link.'));
	});

	it('plans a score-target pill in place and keeps the team planner params', async () => {
		window.history.replaceState(null, '', '/rating-calculator?team=us:test-realm:testchar');
		render(KeystoneTable);
		const pill = screen.getByRole('link', { name: /2000/ });
		const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
		pill.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(true);
		const url = lastReplacedUrl();
		expect(url.searchParams.get('score')).toBe('2000');
		expect(url.searchParams.get('team')).toBe('us:test-realm:testchar');
		expect(get(dungeonData).runs.every((r) => r.mythic_level > 0)).toBe(true);
	});

	it('caps a typed target at the highest plan and keeps the table filled', async () => {
		render(KeystoneTable);
		await fireEvent.input(screen.getByLabelText('Target score'), { target: { value: '4999' } });
		expect(screen.getByText('Highest plan is 4960.')).toBeInTheDocument();
		expect(get(dungeonData).runs.map((r) => r.mythic_level)).toEqual(Array(8).fill(29));
	});

	it('removes a cleared target from the URL and keeps the runs', async () => {
		render(KeystoneTable);
		const input = screen.getByLabelText('Target score');
		await fireEvent.input(input, { target: { value: '2000' } });
		await fireEvent.input(input, { target: { value: '' } });
		const url = lastReplacedUrl();
		expect(url.searchParams.has('score')).toBe(false);
		expect(url.searchParams.get('runs')).toBeTruthy();
	});

	it('stops the key level at two digits', async () => {
		dungeonData.update((d) => {
			d.runs[0] = { ...d.runs[0], mythic_level: 99, score: scoreFormula(99, 1) };
			return d;
		});
		render(KeystoneTable);
		expect(
			screen.getByRole('button', { name: `Raise ${dungeons[0].value} key level` })
		).toBeDisabled();
	});

	it('saves the state once after a burst of changes, and Reset saves at once', async () => {
		pageMock.data = { session: { user: { id: 'user-1' } } };
		render(KeystoneTable);
		await waitFor(() => expect(currentState.load).toHaveBeenCalled());
		vi.useFakeTimers();
		const raise = screen.getByRole('button', { name: `Raise ${dungeons[0].value} key level` });
		await fireEvent.click(raise);
		await fireEvent.click(raise);
		await fireEvent.click(raise);
		expect(currentState.save).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1500);
		expect(currentState.save).toHaveBeenCalledTimes(1);
		expect(vi.mocked(currentState.save).mock.calls[0][0]).toContain('runs=AOF04');

		// A change waiting to be saved is dropped by Reset, which saves the empty state.
		await fireEvent.click(raise);
		await fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
		vi.advanceTimersByTime(1500);
		expect(vi.mocked(currentState.save).mock.calls.slice(1)).toEqual([['']]);
	});

	it('does not show a toast when the saved state is empty', async () => {
		pageMock.data = { session: { user: { id: 'user-1' } } };
		vi.mocked(currentState.load).mockResolvedValue({ urlParams: '', timestamp: 1 });
		render(KeystoneTable);
		await waitFor(() => expect(currentState.load).toHaveBeenCalled());
		await Promise.resolve();
		expect(toast.info).not.toHaveBeenCalled();
		expect(toast.success).not.toHaveBeenCalled();
	});

	it('puts runs left from earlier in the visit back into a bare URL', async () => {
		dungeonData.update((d) => {
			d.runs[0] = { ...d.runs[0], mythic_level: 12, score: scoreFormula(12, 1) };
			return d;
		});
		render(KeystoneTable);
		await waitFor(() => expect(replaceState).toHaveBeenCalled());
		expect(lastReplacedUrl().searchParams.get('runs')).toBe('AOF121');
	});

	it('keeps the table when the import fails', async () => {
		dungeonData.update((d) => {
			d.runs[0] = { ...d.runs[0], mythic_level: 12, score: scoreFormula(12, 1) };
			return d;
		});
		vi.mocked(fetchRuns).mockResolvedValue({ kind: 'error', status: 500 });
		render(KeystoneTable);
		lastAfterNavigate()({
			to: {
				url: new URL('http://localhost/rating-calculator?char=testchar&region=us&realm=test-realm')
			},
			type: 'goto'
		});
		await waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith(
				'Could not load runs from Battle.net. Try again shortly.'
			)
		);
		expect(get(dungeonData).runs[0].mythic_level).toBe(12);
		expect(get(activeCharacter)).toBeNull();
		// The URL, share link and saved state go back to the plan on screen.
		const url = lastReplacedUrl();
		expect(url.searchParams.has('char')).toBe(false);
		expect(url.searchParams.get('runs')).toBe('AOF121');
	});

	it('keeps a planned target when the import fails', async () => {
		vi.mocked(fetchRuns).mockResolvedValue({ kind: 'error', status: 500 });
		render(KeystoneTable);
		const input = screen.getByLabelText('Target score');
		await fireEvent.input(input, { target: { value: '2000' } });
		lastAfterNavigate()({
			to: {
				url: new URL('http://localhost/rating-calculator?char=testchar&region=us&realm=test-realm')
			},
			type: 'goto'
		});
		await waitFor(() => expect(toast.error).toHaveBeenCalled());
		expect(input).toHaveValue('2000');
		const url = lastReplacedUrl();
		expect(url.searchParams.get('score')).toBe('2000');
		expect(url.searchParams.has('char')).toBe(false);
	});

	async function importCharacter() {
		const runs = new Dungeons().runs.map((r) => ({
			...r,
			mythic_level: 10,
			score: scoreFormula(10, 1)
		}));
		vi.mocked(fetchRuns).mockResolvedValue({ kind: 'ok', runs });
		lastAfterNavigate()({
			to: {
				url: new URL('http://localhost/rating-calculator?char=testchar&region=us&realm=test-realm')
			},
			type: 'goto'
		});
		await waitFor(() => expect(get(activeCharacter)?.characterName).toBe('testchar'));
	}

	it('names the character again on return when its runs were not edited', async () => {
		render(KeystoneTable);
		await importCharacter();
		cleanup();
		vi.mocked(replaceState).mockClear();
		render(KeystoneTable);
		await waitFor(() => expect(replaceState).toHaveBeenCalled());
		expect(lastReplacedUrl().searchParams.get('char')).toBe('testchar');
		expect(lastReplacedUrl().searchParams.has('runs')).toBe(false);
	});

	it('writes edited rows, not the character, on return', async () => {
		render(KeystoneTable);
		await importCharacter();
		await fireEvent.click(
			screen.getByRole('button', { name: `Raise ${dungeons[0].value} key level` })
		);
		cleanup();
		vi.mocked(replaceState).mockClear();
		render(KeystoneTable);
		await waitFor(() => expect(replaceState).toHaveBeenCalled());
		const url = lastReplacedUrl();
		expect(url.searchParams.has('char')).toBe(false);
		expect(url.searchParams.get('runs')).toContain('AOF111');
	});

	it('plans a linked score above the highest plan and says it was capped', async () => {
		pageMock.url = new URL('http://localhost/rating-calculator?score=5000');
		render(KeystoneTable);
		await waitFor(() =>
			expect(get(dungeonData).runs.map((r) => r.mythic_level)).toEqual(Array(8).fill(29))
		);
		expect(screen.getByText('Highest plan is 4960.')).toBeInTheDocument();
	});

	it('sends a waiting save when the tab is closed', async () => {
		pageMock.data = { session: { user: { id: 'user-1' } } };
		render(KeystoneTable);
		await waitFor(() => expect(currentState.load).toHaveBeenCalled());
		await fireEvent.click(
			screen.getByRole('button', { name: `Raise ${dungeons[0].value} key level` })
		);
		expect(currentState.save).not.toHaveBeenCalled();
		window.dispatchEvent(new Event('pagehide'));
		expect(currentState.save).toHaveBeenCalledTimes(1);
	});

	it('shows the newest character when two loads answer out of order', async () => {
		const first = deferred<FetchRunsResult>();
		const second = deferred<FetchRunsResult>();
		vi.mocked(fetchRuns).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
		render(KeystoneTable);
		const navigate = lastAfterNavigate();
		navigate({
			to: {
				url: new URL('http://localhost/rating-calculator?char=firsttest&region=us&realm=test-realm')
			},
			type: 'link'
		});
		navigate({
			to: {
				url: new URL(
					'http://localhost/rating-calculator?char=secondtest&region=us&realm=test-realm'
				)
			},
			type: 'link'
		});
		const runs = (level: number) =>
			new Dungeons().runs.map((r) => ({
				...r,
				mythic_level: level,
				score: scoreFormula(level, 1)
			}));
		second.resolve({ kind: 'ok', runs: runs(15) });
		await waitFor(() => expect(get(activeCharacter)?.characterName).toBe('secondtest'));
		first.resolve({ kind: 'ok', runs: runs(5) });
		await new Promise((r) => setTimeout(r, 0));
		expect(get(activeCharacter)?.characterName).toBe('secondtest');
		expect(get(dungeonData).runs[0].mythic_level).toBe(15);
	});

	it('loads a character named by the import form once, without counting it again', async () => {
		vi.mocked(track).mockClear();
		vi.mocked(fetchRuns).mockResolvedValue({ kind: 'ok', runs: new Dungeons().runs });
		render(KeystoneTable);
		const url = new URL(
			'http://localhost/rating-calculator?char=testchar&region=us&realm=test-realm'
		);
		lastAfterNavigate()({ to: { url }, type: 'goto' });
		await waitFor(() => expect(fetchRuns).toHaveBeenCalledTimes(1));
		// A later link to the same character does not fetch it again...
		lastAfterNavigate()({ to: { url }, type: 'link' });
		// ...but importing it again from the form does.
		lastAfterNavigate()({ to: { url }, type: 'goto' });
		await waitFor(() => expect(fetchRuns).toHaveBeenCalledTimes(2));
		expect(track).not.toHaveBeenCalledWith('character_import');
	});
});
