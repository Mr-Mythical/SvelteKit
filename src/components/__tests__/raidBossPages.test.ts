import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/svelte';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('$lib/clientLog', () => ({ logClientError: vi.fn() }));
vi.mock('../charts/averageChart.svelte', async () => ({
	default: (await import('./stubs/emptyStub.svelte')).default
}));
vi.mock('../charts/deathHotspots.svelte', async () => ({
	default: (await import('./stubs/emptyStub.svelte')).default
}));
vi.mock('../charts/bossPreviewChart.svelte', async () => ({
	default: (await import('./stubs/emptyStub.svelte')).default
}));

import GuidePage from '../../routes/raid/boss/[bossname]/[[difficulty]]/+page.svelte';
import BossIndex from '../../routes/raid/boss/+page.svelte';
import * as guideServer from '../../routes/raid/boss/[bossname]/[[difficulty]]/+page.server';
import { bosses, groupedBosses, hasSplitGuides, type Boss } from '$lib/types/bossData';

function guideBoss(): Boss {
	const boss = bosses.find((entry) => hasSplitGuides(entry) && entry.resources?.wowhead);
	if (!boss) throw new Error('expected a current-season boss with resources');
	return boss;
}

describe('boss guide page', () => {
	afterEach(() => cleanup());

	it('shows the outside guides and the chart notes on an encounter guide', () => {
		const boss = guideBoss();
		render(GuidePage, {
			props: { data: { bossId: boss.id, boss, difficulty: 'heroic' } as never }
		});

		// The current tier's guides are encounter guides (overview and phases).
		expect(screen.getByRole('heading', { name: 'Abilities and other guides' })).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Wowhead' })).toHaveAttribute(
			'href',
			boss.resources!.wowhead
		);
		expect(screen.getByRole('heading', { name: 'How to read this chart' })).toBeInTheDocument();
		expect(screen.getByText(/anonymised before display/)).toBeInTheDocument();
	});

	it('renders two identical change notes without a duplicate-key error', () => {
		const boss = guideBoss();
		const mythic = boss.guides!.mythic!;
		const doubled: Boss = {
			...boss,
			guides: {
				...boss.guides!,
				mythic: { ...mythic, changes: ['Same note.', 'Same note.'] }
			}
		};
		render(GuidePage, {
			props: { data: { bossId: boss.id, boss: doubled, difficulty: 'mythic' } as never }
		});
		expect(screen.getAllByText('Same note.')).toHaveLength(2);
	});

	it('describes the deaths per kill and the ranked hotspot windows', () => {
		const boss = guideBoss();
		render(GuidePage, {
			props: { data: { bossId: boss.id, boss, difficulty: 'heroic' } as never }
		});
		// The chart's axis and legend say "Deaths per kill"; the data is per logged kill.
		expect(screen.getByRole('heading', { name: 'Deaths per kill' })).toBeInTheDocument();
		expect(screen.queryByRole('heading', { name: 'Deaths per pull' })).not.toBeInTheDocument();
		expect(
			screen.getByText(
				/The list under the chart ranks the five-second windows with the most deaths/
			)
		).toBeInTheDocument();
		expect(screen.queryByText(/The table under the chart/)).not.toBeInTheDocument();
	});

	it('has no prerender entries and no nested layout', () => {
		expect('entries' in guideServer).toBe(false);
		expect(
			existsSync(resolve(process.cwd(), 'src/routes/raid/boss/[bossname]/+layout.svelte'))
		).toBe(false);
	});
});

describe('boss index page', () => {
	afterEach(() => cleanup());

	it('drops the changelog sentence from the lede', () => {
		render(BossIndex, { props: { data: { raids: groupedBosses() } as never } });
		expect(screen.queryByText(/now has the same phase walkthrough/)).not.toBeInTheDocument();
	});

	it('builds its keywords from the raids it lists', () => {
		const raids = groupedBosses();
		render(BossIndex, { props: { data: { raids } as never } });
		const keywords = document.head.querySelector('meta[name="keywords"]')?.getAttribute('content');
		for (const raid of raids) {
			expect(keywords).toContain(raid.name);
			expect(keywords).toContain(raid.bosses[0].name);
		}
	});
});
