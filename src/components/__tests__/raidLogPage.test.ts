import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/svelte';
import { page } from '$app/state';
import { afterNavigate, goto } from '$app/navigation';
import type { Fight } from '$lib/types/apiTypes';

vi.mock('$lib/clientLog', () => ({ logClientError: vi.fn() }));
vi.mock('$lib/stores/recentReports', () => ({
	recentReports: { addReport: vi.fn(async () => {}) }
}));
vi.mock('../charts/damageChart.svelte', async () => ({
	default: (await import('./stubs/damageChartStub.svelte')).default
}));

import LogPage from '../../routes/raid/logs=[reportcode]/+page.svelte';
import { recentReports } from '$lib/stores/recentReports';

type Navigate = (navigation: {
	type: string;
	to: { url: URL; params: Record<string, string> } | null;
}) => void;

const pageMock = page as unknown as { params: Record<string, string>; url: URL };

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status });
}

function fight(overrides: Partial<Fight>): Fight {
	return {
		id: 1,
		name: 'Testboss Alpha',
		startTime: 0,
		endTime: 245_000,
		encounterID: 9001,
		kill: true,
		bossPercentage: 0,
		difficulty: 4,
		...overrides
	};
}

function deferred<T>() {
	let resolve: (value: T) => void = () => {};
	const promise = new Promise<T>((r) => (resolve = r));
	return { promise, resolve };
}

/** Run the page's afterNavigate callback as the router would. */
function navigate(code: string, fightId?: number, type = 'enter') {
	const calls = vi.mocked(afterNavigate).mock.calls;
	const callback = calls[calls.length - 1][0] as unknown as Navigate;
	const url = new URL(`/raid/logs=${code}`, window.location.origin);
	if (fightId != null) url.searchParams.set('fight', String(fightId));
	callback({ type, to: { url, params: { reportcode: code } } });
}

const averageRow = { time_seconds: 0, avg: 1000, std: 1, n: 10, ci: 1, encounter_id: 9001 };

/** A fetch stub answering every endpoint the log page calls. */
function stubApi(
	fights: Fight[],
	options: { fightsStatus?: number; fightsBody?: unknown; averages?: Record<string, unknown> } = {}
) {
	const calls: { url: string; body: Record<string, unknown> | null }[] = [];
	vi.mocked(fetch).mockImplementation(async (input, init) => {
		const url = String(input);
		const body = init?.body ? JSON.parse(String(init.body)) : null;
		calls.push({ url, body });
		if (url === '/api/fights') {
			return json(
				options.fightsBody ?? { title: 'Test raid night', owner: null, guild: null, fights },
				options.fightsStatus ?? 200
			);
		}
		if (url === '/api/damage-events') {
			return json({
				seriesData: [{ name: 'Total', data: [1, 2], pointStart: 0, pointInterval: 1000 }]
			});
		}
		if (url.startsWith('/api/damage-average')) {
			const answer = options.averages?.[url];
			if (answer instanceof Promise) return answer as Promise<Response>;
			return json(answer ?? []);
		}
		if (url === '/api/browse-logs') return json({ logs: [], total: 0, page: 1, limit: 5 });
		return json({});
	});
	return calls;
}

describe('raid log page', () => {
	beforeEach(() => {
		localStorage.clear();
		vi.mocked(recentReports.addReport).mockImplementation(async () => {});
	});

	afterEach(() => {
		cleanup();
		pageMock.params = {};
	});

	it('starts on the loading skeleton rather than "No report loaded"', () => {
		stubApi([]);
		pageMock.params = { reportcode: 'AaAaAaAaAaAaAaA1' };
		render(LogPage);
		expect(screen.getByRole('status')).toHaveTextContent('Loading the report');
		expect(screen.queryByText('No report loaded')).not.toBeInTheDocument();
	});

	it('explains a report that could not be opened', async () => {
		stubApi([], { fightsStatus: 404, fightsBody: { error: 'Report not found or private.' } });
		pageMock.params = { reportcode: 'AaAaAaAaAaAaAaA2' };
		render(LogPage);
		navigate('AaAaAaAaAaAaAaA2');

		expect(await screen.findByText('Could not open this report')).toBeInTheDocument();
		expect(screen.getByRole('alert')).toHaveTextContent('Report not found or private.');
	});

	it('says so when a report has no boss fights', async () => {
		stubApi([]);
		pageMock.params = { reportcode: 'AaAaAaAaAaAaAaA3' };
		render(LogPage);
		navigate('AaAaAaAaAaAaAaA3');

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'This report has no raid boss fights to show.'
		);
	});

	it('rejects an address without a valid report code', async () => {
		stubApi([]);
		pageMock.params = { reportcode: 'not-a-code' };
		render(LogPage);
		navigate('not-a-code');

		expect(await screen.findByRole('alert')).toHaveTextContent('valid Warcraft Logs report code');
		expect(fetch).not.toHaveBeenCalled();
	});

	it('shows the fights without waiting for the recent-reports save, with a stand-in owner', async () => {
		vi.mocked(recentReports.addReport).mockImplementation(() => new Promise(() => {}));
		stubApi([
			fight({ id: 1, difficulty: 1 }),
			fight({ id: 2, name: 'Testboss Beta', difficulty: 99 })
		]);
		pageMock.params = { reportcode: 'AaAaAaAaAaAaAaA4' };
		render(LogPage);
		navigate('AaAaAaAaAaAaAaA4');

		expect(await screen.findByText('Test raid night')).toBeInTheDocument();
		expect(recentReports.addReport).toHaveBeenCalledWith(
			'AaAaAaAaAaAaAaA4',
			'Test raid night',
			undefined,
			{ name: 'Unknown' }
		);
		// Warcraft Logs difficulty 1 is Raid Finder; unknown ids get a label too.
		expect(screen.getByText('Raid Finder')).toBeInTheDocument();
		expect(screen.getByText('Other difficulty')).toBeInTheDocument();
	});

	it('says when "Kills only" leaves nothing to show', async () => {
		stubApi([fight({ id: 1, kill: false, bossPercentage: 40 })]);
		pageMock.params = { reportcode: 'AaAaAaAaAaAaAaA5' };
		render(LogPage);
		navigate('AaAaAaAaAaAaAaA5');

		await fireEvent.click(await screen.findByRole('checkbox', { name: 'Kills only' }));
		expect(await screen.findByText(/No kills in this report/)).toBeInTheDocument();
	});

	it('opens the ?fight from the address once the fights have loaded', async () => {
		const calls = stubApi([fight({ id: 1 }), fight({ id: 3, name: 'Testboss Beta' })]);
		pageMock.params = { reportcode: 'AaAaAaAaAaAaAaA6' };
		render(LogPage);
		navigate('AaAaAaAaAaAaAaA6', 3);

		expect(await screen.findByTestId('damage-chart')).toBeInTheDocument();
		const damage = calls.find((call) => call.url === '/api/damage-events');
		expect(damage?.body?.fightID).toBe(3);
	});

	it('follows a later navigation to another fight of the same report', async () => {
		const calls = stubApi([fight({ id: 1 }), fight({ id: 2, name: 'Testboss Beta' })]);
		pageMock.params = { reportcode: 'AaAaAaAaAaAaAaA7' };
		render(LogPage);
		navigate('AaAaAaAaAaAaAaA7', 1);
		await screen.findByTestId('damage-chart');

		// "Analyse" on a similar log of the same report, then the router's afterNavigate.
		navigate('AaAaAaAaAaAaAaA7', 2, 'goto');
		await waitFor(() =>
			expect(
				calls.filter((call) => call.url === '/api/damage-events').map((call) => call.body?.fightID)
			).toEqual([1, 2])
		);
		// The report itself was not fetched again.
		expect(calls.filter((call) => call.url === '/api/fights')).toHaveLength(1);
	});

	it('loads another report when the address moves to it', async () => {
		const calls = stubApi([fight({ id: 1 })]);
		pageMock.params = { reportcode: 'AaAaAaAaAaAaAaA8' };
		render(LogPage);
		navigate('AaAaAaAaAaAaAaA8', 1);
		await screen.findByTestId('damage-chart');

		navigate('BbBbBbBbBbBbBbB8', 1, 'goto');
		await waitFor(() =>
			expect(
				calls.filter((call) => call.url === '/api/fights').map((call) => call.body?.code)
			).toEqual(['AaAaAaAaAaAaAaA8', 'BbBbBbBbBbBbBbB8'])
		);
	});

	it('does not reload when the address change is its own', async () => {
		const calls = stubApi([fight({ id: 1 })]);
		pageMock.params = { reportcode: 'AaAaAaAaAaAaAaA9' };
		render(LogPage);
		navigate('AaAaAaAaAaAaAaA9');
		await fireEvent.click(await screen.findByRole('button', { name: /Kill - 4:05/ }));
		await screen.findByTestId('damage-chart');

		const target = String(vi.mocked(goto).mock.calls.at(-1)?.[0]);
		expect(target).toBe('/raid/logs=AaAaAaAaAaAaAaA9?fight=1');
		const before = calls.length;
		navigate('AaAaAaAaAaAaAaA9', 1, 'goto');
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(calls.length).toBe(before);
	});

	it('keeps a late average from an earlier pull off the current one', async () => {
		const lateAverage = deferred<Response>();
		stubApi([fight({ id: 1 }), fight({ id: 2, name: 'Testboss Beta', encounterID: 9002 })], {
			averages: { '/api/damage-average?bossId=9001&difficulty=4': lateAverage.promise }
		});
		pageMock.params = { reportcode: 'CcCcCcCcCcCcCcC1' };
		render(LogPage);
		navigate('CcCcCcCcCcCcCcC1', 1);
		await screen.findByTestId('damage-chart');

		await fireEvent.click(screen.getByRole('button', { name: /Back to fights/ }));
		// The second boss's kill.
		await screen.findByText('Testboss Beta');
		await fireEvent.click(screen.getAllByRole('button', { name: /Kill - 4:05/ })[1]);
		await waitFor(() =>
			expect(screen.getByTestId('damage-chart')).toHaveAttribute('data-encounter', '9002')
		);
		lateAverage.resolve(json([averageRow]));
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(screen.getByTestId('damage-chart')).toHaveAttribute('data-average-points', '0');
	});

	it('draws no average for a Normal pull and does not emphasise Mythic', async () => {
		const calls = stubApi([fight({ id: 1, difficulty: 3 })]);
		pageMock.params = { reportcode: 'CcCcCcCcCcCcCcC2' };
		render(LogPage);
		navigate('CcCcCcCcCcCcCcC2', 1);

		const chart = await screen.findByTestId('damage-chart');
		expect(chart).toHaveAttribute('data-difficulty', 'none');
		expect(screen.getAllByText('Normal').length).toBeGreaterThan(0);
		expect(calls.some((call) => call.url.startsWith('/api/damage-average'))).toBe(false);
	});

	it('pluralises the death count', async () => {
		stubApi([fight({ id: 1 })]);
		pageMock.params = { reportcode: 'CcCcCcCcCcCcCcC3' };
		render(LogPage);
		navigate('CcCcCcCcCcCcCcC3', 1);
		expect(await screen.findByText(/0\s+deaths in total/)).toBeInTheDocument();
	});

	it('clears whole fights the old localStorage cache left behind', () => {
		stubApi([]);
		localStorage.setItem('raid-log:OldOldOldOldOld1:4', '{}');
		localStorage.setItem('damage-average:9001:4', '{}');
		pageMock.params = { reportcode: 'CcCcCcCcCcCcCcC4' };
		render(LogPage);
		expect(localStorage.getItem('raid-log:OldOldOldOldOld1:4')).toBeNull();
		expect(localStorage.getItem('damage-average:9001:4')).toBe('{}');
	});
});
