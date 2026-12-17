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
import {
	bosses,
	groupedBosses,
	hasSplitGuides,
	listedBossGuides,
	type Boss
} from '$lib/types/bossData';
import { SITE_ROUTES } from '$lib/data/siteRoutes';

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

describe('boss guide load', () => {
	type GuideLoadResult = { boss: Boss; difficulty: string };
	function runLoad(bossname: string, difficulty?: string): GuideLoadResult {
		const load = guideServer.load as unknown as (event: {
			params: { bossname: string; difficulty?: string };
		}) => GuideLoadResult;
		return load({ params: { bossname, difficulty } });
	}
	function statusOf(fn: () => unknown): number | undefined {
		try {
			fn();
		} catch (thrown) {
			return (thrown as { status?: number }).status;
		}
		return undefined;
	}

	it('loads every boss guide page the sitemap lists, at the difficulty it is listed under', () => {
		const bossPaths = SITE_ROUTES.filter((route) => /^\/raid\/boss\/[^/]+/.test(route.path));
		expect(bossPaths.length).toBeGreaterThan(0);
		for (const route of bossPaths) {
			const [, , , slug, difficulty] = route.path.split('/');
			const boss = bosses.find((entry) => entry.slug === slug);
			expect(boss).toBeDefined();
			const result = runLoad(slug, difficulty);
			const expected = listedBossGuides(boss!).map((entry) => entry.difficulty);
			expect(result.difficulty).toBe(difficulty ? 'mythic' : expected[0]);
		}
	});

	it('answers 404 for /mythic on a boss with a single guide, and for an unknown boss', () => {
		const single = bosses.find((entry) => !hasSplitGuides(entry));
		if (single) expect(statusOf(() => runLoad(single.slug, 'mythic'))).toBe(404);
		expect(statusOf(() => runLoad('not-a-real-boss'))).toBe(404);
		expect(statusOf(() => runLoad(guideBoss().slug, 'normal'))).toBe(404);
	});

	it('redirects /heroic to the plain path', () => {
		const boss = guideBoss();
		const thrown = (() => {
			try {
				runLoad(boss.slug, 'heroic');
			} catch (e) {
				return e as { status?: number; location?: string };
			}
			return null;
		})();
		expect(thrown?.status).toBe(301);
		expect(thrown?.location).toBe(`/raid/boss/${boss.slug}`);
	});
});

describe('boss index page', () => {
	afterEach(() => cleanup());

	it('drops the changelog sentence from the lede', () => {
		render(BossIndex, { props: { data: { raids: groupedBosses() } as never } });
		expect(screen.queryByText(/now has the same phase walkthrough/)).not.toBeInTheDocument();
	});

	it('says the curves come from Heroic and Mythic logs, as the Heroic preview charts do', () => {
		render(BossIndex, { props: { data: { raids: groupedBosses() } as never } });
		expect(screen.getByText(/from public Heroic and Mythic logs/)).toBeInTheDocument();
		expect(screen.queryByText(/from public Mythic logs/)).not.toBeInTheDocument();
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
