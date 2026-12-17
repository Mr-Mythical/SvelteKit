import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import { currentSeasonBosses, defaultChartDifficulty } from '$lib/types/bossData';
import { BOSS_GUIDES, GEARING, SCORE_CALCULATOR, TEAM_PLANNER } from '$lib/data/siteNav';

// Shows the props the page passes instead of fetching chart data.
vi.mock('../../components/charts/bossPreviewChart.svelte', async () => ({
	default: (await import('./stubs/previewChartStub.svelte')).default
}));
vi.mock('../../components/home/dashboard.svelte', async () => ({
	default: (await import('../../components/__tests__/stubs/emptyStub.svelte')).default
}));

import Page from '../+page.svelte';

const data = {
	session: null,
	supporter: false,
	validation: null,
	dashboard: null,
	scoreTiers: null
};

function renderHome() {
	type Props = Parameters<typeof render<typeof Page>>[1];
	return render(Page, { props: { data } } as Props);
}

describe('Home page tool names and boss preview', () => {
	it('names each tool the way the site menu does', () => {
		const { container } = renderHome();
		const eyebrows = [...container.querySelectorAll('.tool-eyebrow')].map((el) =>
			el.textContent?.trim()
		);
		for (const link of [SCORE_CALCULATOR, TEAM_PLANNER, GEARING, BOSS_GUIDES]) {
			expect(eyebrows).toContain(link.label);
		}
	});

	it('previews the first boss at the difficulty its guide page opens on', () => {
		renderHome();
		const boss = currentSeasonBosses()[0];
		const chart = screen.getByTestId('preview-chart');
		expect(chart).toHaveAttribute('data-boss', String(boss.id));
		expect(chart).toHaveAttribute('data-difficulty', defaultChartDifficulty(boss));
	});
});
