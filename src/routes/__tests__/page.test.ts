import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import Page from '../+page.svelte';
import {
	BOSS_GUIDES,
	GEARING,
	LOG_VISUALIZER,
	SCORE_CALCULATOR,
	TEAM_PLANNER
} from '$lib/data/siteNav';

const homeData = {
	session: null,
	supporter: false,
	validation: {
		upgrade_picks_pct: 96.4,
		upgrade_size_error_pct: 0.41,
		dps_read_error_pct: 1.22,
		spec_count: 36,
		checked_label: '12 Aug 2026'
	},
	dashboard: null,
	scoreTiers: null
};

function renderHome() {
	return render(Page, { props: { data: homeData } });
}

describe('Homepage', () => {
	it('renders the score calculator section', () => {
		renderHome();

		expect(screen.getByText('See the keys you need.')).toBeInTheDocument();
	});

	it('displays the score calculator description', () => {
		renderHome();

		expect(
			screen.getByText(/Set a target rating and see the keystones that get you there/)
		).toBeInTheDocument();
	});

	it('has a raid log visualizer section', () => {
		renderHome();

		expect(screen.getByText('See your raid logs on one timeline.')).toBeInTheDocument();
	});

	it('names each tool in its eyebrow the way the site navigation does', () => {
		const { container } = renderHome();

		const eyebrows = [...container.querySelectorAll('.tool-eyebrow')].map((el) =>
			el.textContent?.trim()
		);
		for (const link of [SCORE_CALCULATOR, TEAM_PLANNER, GEARING, LOG_VISUALIZER, BOSS_GUIDES]) {
			expect(eyebrows).toContain(link.label);
		}
	});

	it('has a farm priority gearing section with accuracy', () => {
		renderHome();

		expect(screen.getByText('See what to farm first, instantly.')).toBeInTheDocument();
		expect(
			screen.getByText('Typical farm scans finish immediately, with no SimC wait')
		).toBeInTheDocument();
		expect(screen.getByText('96.4%')).toBeInTheDocument();
		expect(screen.getByText('upgrade picks')).toBeInTheDocument();
	});

	it('staggers toolkit headlines left and right', () => {
		const { container } = renderHome();

		const rows = [...container.querySelectorAll('.tools > .tool-row')];
		expect(rows).toHaveLength(6);
		rows.forEach((row, i) => {
			if (i % 2 === 0) expect(row).not.toHaveClass('tool-row--reverse');
			else expect(row).toHaveClass('tool-row--reverse');
		});

		const headings = screen.getAllByRole('heading').map((heading) => heading.textContent);
		expect(headings).toEqual([
			'Mr. Mythical',
			'See the keys you need.',
			'Find the key that lifts the whole group.',
			'See what to farm first, instantly.',
			'See your raid logs on one timeline.',
			'Read the spikes that decide pulls.',
			'Mr. Mythical addons',
			'Built by a player, for keys and pulls.'
		]);
		expect(
			screen.getByRole('heading', { level: 2, name: 'See what to farm first, instantly.' })
		).toBeInTheDocument();
	});

	it('leads straight from the intro into the tools, with no search row', () => {
		renderHome();

		expect(screen.getByText(/Look up any character or guild/)).toBeInTheDocument();
		// Search lives in the header only.
		expect(screen.queryByRole('combobox')).toBeNull();
		expect(screen.queryByRole('search')).toBeNull();
	});

	it('ends with one section for the Discord and the about page', () => {
		const { container } = renderHome();

		expect(container.querySelector('.discord')).toBeNull();
		const community = screen.getByRole('region', {
			name: 'Built by a player, for keys and pulls.'
		});
		expect(community.querySelector('a[href="/about"]')).toBeTruthy();
		expect(community.querySelector('a[href*="discord"]')).toBeTruthy();
	});

	it('renders main content structure', () => {
		renderHome();

		const main = screen.getByRole('main');
		expect(main).toBeInTheDocument();
		expect(main).toHaveClass('home');
	});
});
