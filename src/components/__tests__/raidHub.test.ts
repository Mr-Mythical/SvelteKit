import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/svelte';
import { goto } from '$app/navigation';
import type { BrowsedLog } from '$lib/types/apiTypes';

vi.mock('$lib/clientLog', () => ({ logClientError: vi.fn() }));
vi.mock('$lib/analytics/client', () => ({ track: vi.fn() }));
vi.mock('svelte-chartjs', () => ({ Chart: () => null }));

import RaidHub from '../../routes/raid/+page.svelte';
import { logClientError } from '$lib/clientLog';
import { RAIDS } from '$lib/types/bossData';

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status });
}

function logs(count: number, offset = 0): BrowsedLog[] {
	return Array.from({ length: count }, (_, index) => ({
		log_code: `AaAaAaAaAaAaA${String(100 + offset + index)}`,
		title: 'Testboss Alpha',
		boss_name: 'Testboss Alpha',
		duration_seconds: 240,
		healer_composition: [],
		fight_id: offset + index + 1,
		start_time: 0,
		end_time: 240_000
	}));
}

const fetchMock = vi.fn(async (_input: unknown, _init?: RequestInit) => json({}));

function browseBodies(): Record<string, unknown>[] {
	return fetchMock.mock.calls
		.filter(([input]) => String(input) === '/api/browse-logs')
		.map(([, init]) => JSON.parse(String(init?.body)));
}

describe('raid hub', () => {
	beforeEach(() => {
		vi.mocked(goto).mockImplementation(async () => {});
		fetchMock.mockReset();
		fetchMock.mockImplementation(async () => json({}));
		vi.stubGlobal('fetch', fetchMock);
	});

	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
	});

	it('says the boss profiles come from Heroic and Mythic kills, not Mythic alone', () => {
		const { container } = render(RaidHub);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toMatch(/death hotspots from public Heroic and Mythic kills/);
		expect(text).toMatch(/computed from public Heroic and Mythic kills/);
		expect(text).not.toMatch(/Mythic progression kills/);
	});

	it('opens a report on the log page without asking Warcraft Logs first', async () => {
		render(RaidHub);
		const input = screen.getByLabelText('Warcraft Logs link or code');
		await fireEvent.input(input, {
			target: { value: 'https://www.warcraftlogs.com/reports/AbCdEfGh12345678#fight=3' }
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Open report' }));

		expect(goto).toHaveBeenCalledWith('/raid/logs=AbCdEfGh12345678');
		expect(fetchMock).not.toHaveBeenCalledWith('/api/fights', expect.anything());
	});

	it('opens a report once however often Enter is pressed', async () => {
		vi.mocked(goto).mockImplementation(() => new Promise(() => {}));
		render(RaidHub);
		const input = screen.getByLabelText('Warcraft Logs link or code');
		await fireEvent.input(input, { target: { value: 'AbCdEfGh12345678' } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		await fireEvent.keyDown(input, { key: 'Enter' });

		expect(goto).toHaveBeenCalledTimes(1);
	});

	it('explains an input that is not a report', async () => {
		render(RaidHub);
		await fireEvent.input(screen.getByLabelText('Warcraft Logs link or code'), {
			target: { value: 'not a report' }
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Open report' }));

		expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid Warcraft Logs report');
		expect(goto).not.toHaveBeenCalled();
	});

	it('pages through public logs with the filters of the last search', async () => {
		fetchMock.mockImplementation(async (_input, init) => {
			const body = JSON.parse(String(init?.body));
			return json({ logs: logs(10, (body.page - 1) * 10), total: 25, page: body.page, limit: 10 });
		});
		render(RaidHub);
		await fireEvent.input(screen.getByLabelText('Min duration'), { target: { value: '3' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Search logs' }));
		expect(await screen.findByText('Page 1 of 3')).toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: 'Next' }));
		expect(await screen.findByText('Page 2 of 3')).toBeInTheDocument();
		expect(browseBodies()).toEqual([
			expect.objectContaining({ minDuration: 180, page: 1, limit: 10 }),
			expect.objectContaining({ minDuration: 180, page: 2, limit: 10 })
		]);
	});

	it('reports a failed search instead of suggesting broader filters', async () => {
		fetchMock.mockImplementation(async () => json({ error: 'Could not load the logs.' }, 500));
		render(RaidHub);
		await fireEvent.click(screen.getByRole('button', { name: 'Search logs' }));

		await waitFor(() =>
			expect(
				screen.getByText('Logs could not be loaded. Try again in a moment.')
			).toBeInTheDocument()
		);
		expect(screen.queryByText(/Try broadening your search/)).not.toBeInTheDocument();
		expect(logClientError).toHaveBeenCalled();
	});

	it('does not claim "no logs found" before any search', () => {
		render(RaidHub);
		expect(screen.queryByText(/No logs found/)).not.toBeInTheDocument();
		expect(screen.queryByText(/Found logs/)).not.toBeInTheDocument();
	});

	it('names the guide panel after the current raid', () => {
		render(RaidHub);
		const current = Object.values(RAIDS).find((raid) => raid.current)!;
		expect(screen.getByRole('heading', { name: `${current.name} guides` })).toBeInTheDocument();
	});

	it('does not repeat the section headings inside the panels', () => {
		render(RaidHub);
		expect(screen.queryByText('Browse Raid Logs')).not.toBeInTheDocument();
		expect(screen.getAllByText('Your reports')).toHaveLength(1);
	});
});
