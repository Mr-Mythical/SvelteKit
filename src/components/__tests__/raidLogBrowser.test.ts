import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/svelte';
import type { BrowsedLog } from '$lib/types/apiTypes';
import LogBrowser from '../raid/logBrowser.svelte';
import LogBrowserResult from '../raid/logBrowserResult.svelte';

function log(overrides: Partial<BrowsedLog> = {}): BrowsedLog {
	return {
		log_code: 'AaAaAaAaAaAaAaA1',
		title: 'Testboss Alpha',
		boss_name: 'Testboss Alpha',
		duration_seconds: 245,
		healer_composition: ['Priest-Holy'],
		log_url: 'https://www.warcraftlogs.com/reports/AaAaAaAaAaAaAaA1#fight=3',
		fight_id: 3,
		start_time: 0,
		end_time: 245_000,
		...overrides
	};
}

async function setMinutes(label: string, value: string) {
	await fireEvent.input(screen.getByLabelText(label), { target: { value } });
}

describe('LogBrowser filters', () => {
	afterEach(() => cleanup());

	it('sends durations in whole seconds', async () => {
		const onsearch = vi.fn();
		render(LogBrowser, { props: { onsearch } });
		await setMinutes('Min duration', '2.5');
		await setMinutes('Max duration', '10');
		await fireEvent.click(screen.getByRole('button', { name: 'Search logs' }));

		expect(onsearch).toHaveBeenCalledWith({
			bossId: undefined,
			minDuration: 150,
			maxDuration: 600,
			healerSpecs: undefined
		});
	});

	it('refuses negative durations', async () => {
		const onsearch = vi.fn();
		render(LogBrowser, { props: { onsearch } });
		await setMinutes('Min duration', '-1');
		await fireEvent.click(screen.getByRole('button', { name: 'Search logs' }));

		expect(onsearch).not.toHaveBeenCalled();
		expect(screen.getByRole('alert')).toHaveTextContent('Durations cannot be negative.');
		expect(screen.getByLabelText('Min duration')).toHaveAttribute('min', '0');
	});

	it('refuses a minimum longer than the maximum', async () => {
		const onsearch = vi.fn();
		render(LogBrowser, { props: { onsearch } });
		await setMinutes('Min duration', '10');
		await setMinutes('Max duration', '3');
		await fireEvent.click(screen.getByRole('button', { name: 'Search logs' }));

		expect(onsearch).not.toHaveBeenCalled();
		expect(screen.getByRole('alert')).toHaveTextContent('longer than the maximum');
	});

	it('groups the healer checkboxes under a legend', () => {
		render(LogBrowser);
		expect(screen.getByRole('group', { name: 'Healer composition' })).toBeInTheDocument();
	});

	it('leaves out the card heading unless one is given', () => {
		render(LogBrowser);
		expect(screen.queryByText('Browse Raid Logs')).not.toBeInTheDocument();
	});
});

describe('LogBrowserResult', () => {
	afterEach(() => cleanup());

	it('links to Warcraft Logs without a button inside a link', () => {
		render(LogBrowserResult, { props: { logs: [log()], totalLogs: 1 } });

		const link = screen.getByRole('link', {
			name: 'Open Testboss Alpha pull (4m 5s) on Warcraft Logs (opens in a new tab)'
		});
		expect(link).toHaveAttribute('href', log().log_url);
		expect(link).toHaveAttribute('target', '_blank');
		expect(link.querySelector('button')).toBeNull();
		expect(link).toHaveTextContent('Warcraft Logs');
	});

	it('names each Analyse button after its pull', async () => {
		const onanalyzeLog = vi.fn();
		render(LogBrowserResult, { props: { logs: [log()], totalLogs: 1, onanalyzeLog } });
		await fireEvent.click(
			screen.getByRole('button', { name: 'Analyse Testboss Alpha pull (4m 5s) here' })
		);
		expect(onanalyzeLog).toHaveBeenCalledWith(log());
	});

	it('shows a prompt, not "no logs found", before the first search', () => {
		render(LogBrowserResult, { props: { searched: false } });
		expect(screen.getByText(/then search/)).toBeInTheDocument();
		expect(screen.queryByText(/No logs found/)).not.toBeInTheDocument();
	});

	it('shows the empty message once after a search', () => {
		render(LogBrowserResult, { props: { searched: true } });
		expect(screen.getAllByText(/No logs found matching your criteria/)).toHaveLength(1);
	});

	it('says what a list without filters of its own has when it is empty', () => {
		render(LogBrowserResult, {
			props: {
				searched: true,
				bare: true,
				emptyText: 'No public kills with this healer comp yet.'
			}
		});
		expect(screen.getByText('No public kills with this healer comp yet.')).toBeInTheDocument();
		expect(screen.queryByText(/broadening/)).not.toBeInTheDocument();
	});

	it('reports a failed search as a failure', () => {
		render(LogBrowserResult, {
			props: { searched: true, error: 'Logs could not be loaded. Try again in a moment.' }
		});
		expect(screen.getByRole('alert')).toHaveTextContent('Logs could not be loaded');
		expect(screen.queryByText(/No logs found/)).not.toBeInTheDocument();
	});

	it('shows the empty message in bare mode too, with a pluralised count', () => {
		render(LogBrowserResult, {
			props: { bare: true, title: 'Similar healer comps', description: 'Seeded.', totalLogs: 1 }
		});
		expect(screen.getByText('1 log in total')).toBeInTheDocument();
		expect(screen.getByText(/No logs found matching your criteria/)).toBeInTheDocument();
	});

	it('writes a large bare count with separators and the plural noun', () => {
		render(LogBrowserResult, {
			props: { bare: true, title: 'Similar healer comps', totalLogs: 1234 }
		});
		expect(screen.getByText('1,234 logs in total')).toBeInTheDocument();
	});

	it('hides the bare count while loading', () => {
		render(LogBrowserResult, { props: { bare: true, loading: true, totalLogs: 0 } });
		expect(screen.queryByText(/in total/)).not.toBeInTheDocument();
	});

	it('keeps the default heading in step with the total', async () => {
		const { rerender } = render(LogBrowserResult, { props: { totalLogs: 0 } });
		expect(screen.getByText('Found logs (0)')).toBeInTheDocument();
		await rerender({ totalLogs: 12 });
		expect(screen.getByText('Found logs (12)')).toBeInTheDocument();
	});

	it('shows no "Found logs" count before a search, while searching or after a failure', async () => {
		const { rerender } = render(LogBrowserResult, { props: { searched: false, totalLogs: 0 } });
		expect(screen.queryByText(/Found logs/)).not.toBeInTheDocument();
		expect(screen.getByText('Search results')).toBeInTheDocument();
		await rerender({ searched: true, loading: true });
		expect(screen.queryByText(/Found logs/)).not.toBeInTheDocument();
		await rerender({ loading: false, error: 'Logs could not be loaded.' });
		expect(screen.queryByText(/Found logs/)).not.toBeInTheDocument();
		await rerender({ error: '', totalLogs: 3 });
		expect(screen.getByText('Found logs (3)')).toBeInTheDocument();
	});
});
