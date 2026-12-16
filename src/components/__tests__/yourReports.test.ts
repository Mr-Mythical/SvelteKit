import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/svelte';
import { writable } from 'svelte/store';
import { page } from '$app/state';

const recentList = writable<unknown[]>([]);
const recentLoading = writable(false);
const recentSource = writable<'api' | 'local-storage' | null>(null);

vi.mock('$lib/stores/recentReports', () => ({
	recentReports: {
		subscribe: (fn: (value: unknown[]) => void) => recentList.subscribe(fn),
		loading: { subscribe: (fn: (value: boolean) => void) => recentLoading.subscribe(fn) },
		source: { subscribe: (fn: (value: unknown) => void) => recentSource.subscribe(fn) },
		init: vi.fn(async () => {})
	}
}));
vi.mock('@auth/sveltekit/client', () => ({ signIn: vi.fn(async () => {}) }));
vi.mock('$lib/analytics/client', () => ({ track: vi.fn() }));
vi.mock('$lib/clientLog', () => ({ logClientError: vi.fn() }));

import YourReports from '../raid/yourReports.svelte';
import { recentReports } from '$lib/stores/recentReports';
import { signIn } from '@auth/sveltekit/client';
import { track } from '$lib/analytics/client';

const pageMock = page as unknown as { data: Record<string, unknown> };

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status });
}

function report(index: number, guild: string | null, owner: { name: string } | null = null) {
	return {
		code: `AaAaAaAaAaAaA${String(100 + index)}`,
		title: `Raid night ${index}`,
		timestamp: 1_765_000_000_000 + index,
		guild: guild ? { name: guild } : null,
		owner
	};
}

const fetchMock = vi.fn(async (_input: unknown) => json({ reports: [], guilds: [] }));

describe('YourReports', () => {
	beforeEach(() => {
		recentList.set([]);
		recentSource.set(null);
		fetchMock.mockReset();
		vi.stubGlobal('fetch', fetchMock);
	});

	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
		pageMock.data = {};
	});

	it('signs a visitor in through Battle.net directly and counts the click', async () => {
		render(YourReports, { props: { onSelectReport: vi.fn() } });
		await fireEvent.click(screen.getByRole('button', { name: 'Sign in with Battle.net' }));

		expect(track).toHaveBeenCalledWith('sign_in_click', 'raid_reports');
		expect(signIn).toHaveBeenCalledWith('battlenet');
		expect(screen.queryByRole('link', { name: /Sign in/ })).not.toBeInTheDocument();
	});

	it('asks for nothing while signed out', () => {
		render(YourReports, { props: { onSelectReport: vi.fn() } });
		expect(recentReports.init).not.toHaveBeenCalled();
		expect(fetchMock).not.toHaveBeenCalled();
		// The section above already says "Your reports".
		expect(screen.queryByText('Your reports')).not.toBeInTheDocument();
	});

	it('shows a report without an uploader instead of failing', async () => {
		pageMock.data = { session: { user: { id: 'user-1' } } };
		recentList.set([{ code: 'AaAaAaAaAaAaAaA1', timestamp: 1, title: 'Old night', owner: null }]);
		fetchMock.mockImplementation(async () =>
			json({ reports: [report(1, 'Test Guild')], guilds: [{ name: 'Test Guild', count: 1 }] })
		);
		render(YourReports, { props: { onSelectReport: vi.fn() } });

		expect(await screen.findByText('Raid night 1')).toBeInTheDocument();
		expect(screen.getAllByText('By: Unknown')).toHaveLength(2);
	});

	it("says the list covers the guilds of the player's characters when it is empty", async () => {
		pageMock.data = { session: { user: { id: 'user-1' } } };
		fetchMock.mockImplementation(async () => json({ reports: [], guilds: [] }));
		render(YourReports, { props: { onSelectReport: vi.fn() } });

		expect(
			await screen.findByText("No recent reports from your characters' guilds.")
		).toBeInTheDocument();
	});

	it('says when the character reports could not be loaded', async () => {
		pageMock.data = { session: { user: { id: 'user-1' } } };
		fetchMock.mockImplementation(async () => json({ error: 'down' }, 500));
		render(YourReports, { props: { onSelectReport: vi.fn() } });

		expect(await screen.findByRole('alert')).toHaveTextContent('Reports could not be loaded');
		expect(screen.queryByText(/characters' guilds/)).not.toBeInTheDocument();
	});

	it('marks the active guild chip and keeps the chosen filter across a refresh', async () => {
		pageMock.data = { session: { user: { id: 'user-1' } } };
		fetchMock.mockImplementation(async () =>
			json({
				reports: [report(1, 'Guild One'), report(2, 'Guild Two'), report(3, 'Guild Two')],
				guilds: [
					{ name: 'Guild One', count: 1 },
					{ name: 'Guild Two', count: 2 }
				]
			})
		);
		render(YourReports, { props: { onSelectReport: vi.fn() } });

		const busiest = await screen.findByRole('button', { name: /^Guild Two/ });
		expect(busiest).toHaveAttribute('aria-pressed', 'true');

		const all = screen.getByRole('button', { name: 'All' });
		await fireEvent.click(all);
		expect(all).toHaveAttribute('aria-pressed', 'true');

		await fireEvent.click(screen.getByRole('button', { name: 'Sync character reports' }));
		await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
		await waitFor(() =>
			expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true')
		);
	});

	it('lets every report be reached, not only the first six', async () => {
		pageMock.data = { session: { user: { id: 'user-1' } } };
		const reports = Array.from({ length: 8 }, (_, index) => report(index, 'Test Guild'));
		fetchMock.mockImplementation(async () =>
			json({ reports, guilds: [{ name: 'Test Guild', count: 8 }] })
		);
		render(YourReports, { props: { onSelectReport: vi.fn() } });

		await screen.findByText('Raid night 0');
		expect(screen.queryByText('Raid night 7')).not.toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Show all 8 reports' }));
		expect(screen.getByText('Raid night 7')).toBeInTheDocument();
	});

	it('says when the recent list is the offline copy', async () => {
		pageMock.data = { session: { user: { id: 'user-1' } } };
		recentList.set([
			{ code: 'AaAaAaAaAaAaAaA1', timestamp: 1, title: 'Old night', owner: { name: 'Testchar' } }
		]);
		recentSource.set('local-storage');
		fetchMock.mockImplementation(async () => json({ reports: [], guilds: [] }));
		render(YourReports, { props: { onSelectReport: vi.fn() } });

		expect(await screen.findByText(/Offline copy/)).toBeInTheDocument();
	});
});
