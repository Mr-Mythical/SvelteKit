import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { goto } from '$app/navigation';
import type { SearchResult } from '$lib/calculations/siteSearch';
import SiteSearch from '../layout/siteSearch.svelte';

vi.mock('$lib/analytics/client', () => ({ track: vi.fn() }));

function result(name: string): SearchResult {
	return {
		type: 'character',
		name,
		href: `/character/eu/silvermoon/${name.toLowerCase()}`,
		realmName: 'Silvermoon',
		region: 'eu',
		className: 'Mage',
		score: 2500,
		members: null,
		lookup: false
	};
}

/** A fetch that answers each search only when the test says so. */
function controlledFetch() {
	const pending = new Map<string, (response: Response) => void>();
	const calls = new Map<string, number>();
	vi.mocked(fetch).mockImplementation((input) => {
		const q = new URL(String(input), 'http://localhost').searchParams.get('q') ?? '';
		calls.set(q, (calls.get(q) ?? 0) + 1);
		return new Promise<Response>((resolve, reject) => {
			pending.set(q, resolve);
			// Aborted searches reject as the browser does.
			const signal = (vi.mocked(fetch).mock.lastCall?.[1] as RequestInit | undefined)?.signal;
			signal?.addEventListener('abort', () =>
				reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
			);
		});
	});
	return {
		answer(q: string, names: string[]) {
			pending.get(q)?.(new Response(JSON.stringify({ results: names.map(result) })));
		},
		fail(q: string) {
			pending.get(q)?.(new Response('down', { status: 503 }));
		},
		asked: (q: string) => pending.has(q),
		calls: (q: string) => calls.get(q) ?? 0
	};
}

async function type(input: HTMLElement, value: string) {
	await fireEvent.input(input, { target: { value } });
}

describe('SiteSearch', () => {
	beforeEach(() => {
		vi.mocked(goto).mockClear();
		// jsdom has no scrollIntoView; the field scrolls the active option into view.
		Element.prototype.scrollIntoView = vi.fn();
	});

	afterEach(() => {
		vi.mocked(fetch).mockReset();
	});

	it('opens the first result when Enter was pressed before it arrived', async () => {
		const server = controlledFetch();
		render(SiteSearch);
		const input = screen.getByRole('combobox');
		await fireEvent.focus(input);
		await type(input, 'frostwick');
		await waitFor(() => expect(server.asked('frostwick')).toBe(true));
		await fireEvent.keyDown(input, { key: 'Enter' });
		server.answer('frostwick', ['Frostwick']);
		await waitFor(() => expect(goto).toHaveBeenCalledWith('/character/eu/silvermoon/frostwick'));
	});

	it('does not open a later search Enter was never pressed for', async () => {
		const server = controlledFetch();
		render(SiteSearch);
		const input = screen.getByRole('combobox');
		await fireEvent.focus(input);
		await type(input, 'em');
		await fireEvent.keyDown(input, { key: 'Enter' });
		// Backspace below two letters before the answer comes back.
		await type(input, 'e');
		await type(input, 'emberglow');
		await waitFor(() => expect(server.asked('emberglow')).toBe(true));
		server.answer('emberglow', ['Emberglow']);
		await waitFor(() => expect(screen.getByRole('option')).toBeInTheDocument());
		expect(goto).not.toHaveBeenCalled();
	});

	it('forgets a pending Enter when Escape clears the field', async () => {
		const server = controlledFetch();
		render(SiteSearch);
		const input = screen.getByRole('combobox');
		await fireEvent.focus(input);
		await type(input, 'mistvale');
		await waitFor(() => expect(server.asked('mistvale')).toBe(true));
		await fireEvent.keyDown(input, { key: 'Enter' });
		await fireEvent.keyDown(input, { key: 'Escape' });
		await fireEvent.keyDown(input, { key: 'Escape' });
		expect((input as HTMLInputElement).value).toBe('');
		await type(input, 'mistvale');
		await waitFor(() => expect(server.calls('mistvale')).toBe(2));
		server.answer('mistvale', ['Mistvale']);
		await waitFor(() => expect(screen.getByRole('option')).toBeInTheDocument());
		expect(goto).not.toHaveBeenCalled();
	});

	it('forgets a pending Enter when Escape only closes the popup', async () => {
		const server = controlledFetch();
		render(SiteSearch);
		const input = screen.getByRole('combobox');
		await fireEvent.focus(input);
		await type(input, 'duskmere');
		await waitFor(() => expect(server.asked('duskmere')).toBe(true));
		await fireEvent.keyDown(input, { key: 'Enter' });
		// One Escape: the popup closes but the text stays.
		await fireEvent.keyDown(input, { key: 'Escape' });
		expect((input as HTMLInputElement).value).toBe('duskmere');
		server.answer('duskmere', ['Duskmere']);
		// Open the list again to be sure the answer has arrived.
		await fireEvent.keyDown(input, { key: 'ArrowDown' });
		await waitFor(() => expect(screen.getByRole('option')).toBeInTheDocument());
		expect(goto).not.toHaveBeenCalled();
	});

	it('forgets a pending Enter when focus leaves the search', async () => {
		const server = controlledFetch();
		const outside = document.createElement('button');
		document.body.append(outside);
		render(SiteSearch);
		const input = screen.getByRole('combobox');
		await fireEvent.focus(input);
		await type(input, 'thornhollow');
		await waitFor(() => expect(server.asked('thornhollow')).toBe(true));
		await fireEvent.keyDown(input, { key: 'Enter' });
		await fireEvent.focusOut(input, { relatedTarget: outside });
		server.answer('thornhollow', ['Thornhollow']);
		await fireEvent.focus(input);
		await fireEvent.keyDown(input, { key: 'ArrowDown' });
		await waitFor(() => expect(screen.getByRole('option')).toBeInTheDocument());
		expect(goto).not.toHaveBeenCalled();
		outside.remove();
	});

	it('still takes Enter for a new search after one failed', async () => {
		const server = controlledFetch();
		render(SiteSearch);
		const input = screen.getByRole('combobox');
		await fireEvent.focus(input);
		await type(input, 'stonebrook');
		await waitFor(() => expect(server.asked('stonebrook')).toBe(true));
		server.fail('stonebrook');
		await waitFor(() =>
			expect(screen.getByText(/Search isn't available right now/)).toBeInTheDocument()
		);

		await type(input, 'stonebrooks');
		await waitFor(() => expect(server.asked('stonebrooks')).toBe(true));
		await fireEvent.keyDown(input, { key: 'Enter' });
		server.answer('stonebrooks', ['Stonebrooks']);
		await waitFor(() => expect(goto).toHaveBeenCalledWith('/character/eu/silvermoon/stonebrooks'));
	});

	it('keeps focus in the field when the popup is pressed, so its links stay clickable', async () => {
		render(SiteSearch);
		const input = screen.getByRole('combobox');
		await fireEvent.focus(input);
		await type(input, 'x');
		const link = screen.getByRole('link', { name: 'character lookup' });
		// fireEvent returns false when the default (moving focus) was prevented.
		expect(await fireEvent.mouseDown(link)).toBe(false);
	});

	it('tells people they can paste a team link', async () => {
		render(SiteSearch, { variant: 'panel' });
		await fireEvent.focus(screen.getByRole('combobox'));
		expect(screen.getByText(/or paste a team link/)).toBeInTheDocument();
	});
});
