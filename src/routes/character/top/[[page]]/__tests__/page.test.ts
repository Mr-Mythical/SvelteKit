import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import { page } from '$app/state';

const collection = vi.hoisted(() => ({
	countSitemapCharacters: vi.fn(),
	directoryCharacters: vi.fn()
}));
vi.mock('$lib/db/playerCollection', () => collection);
vi.mock('$lib/server/characterSitemap', () => ({ sitemapCharacterLimit: () => 5000 }));
vi.mock('$lib/server/logger', () => ({ logServerError: vi.fn() }));

import { load } from '../+page.server';
import Page from '../+page.svelte';

type Event = Parameters<typeof load>[0];
type Data = { characters: { rank: number }[] };

const row = (name: string, score: number, rank?: number) => ({
	region: 'eu',
	realm: 'tarren-mill',
	name: name.toLowerCase(),
	displayName: name,
	className: 'Mage',
	specName: 'Frost',
	score,
	...(rank === undefined ? {} : { rank })
});

const call = (page?: string) => load({ params: { page } } as unknown as Event) as Promise<Data>;

beforeEach(() => {
	vi.clearAllMocks();
	collection.countSitemapCharacters.mockResolvedValue(250);
});

describe('the top characters list', () => {
	it('ranks rows by their place on the stored list, so a hidden character leaves a gap', async () => {
		// Place 102 was hidden after the list was built.
		collection.directoryCharacters.mockResolvedValue([
			row('Aldwyn', 3400.4, 101),
			row('Brisa', 3390, 103)
		]);
		const data = await call('2');
		expect(data.characters.map((c) => c.rank)).toEqual([101, 103]);
	});

	it('numbers rows by their place on the page when the query gives no place', async () => {
		collection.directoryCharacters.mockResolvedValue([row('Aldwyn', 3400), row('Brisa', 3390)]);
		const data = await call('2');
		expect(data.characters.map((c) => c.rank)).toEqual([101, 102]);
	});

	it('shows the range of the ranks on the page, and each score in its colour', async () => {
		collection.directoryCharacters.mockResolvedValue([
			row('Aldwyn', 3400, 101),
			row('Brisa', 3390, 103)
		]);
		const data = await call('2');
		page.data.scoreTiers = [
			[3000, 'ff8000'],
			[200, 'ffffff']
		];
		render(Page, { props: { data: data as never } });
		expect(screen.getByText(/Ranks 101 to 103 of/)).toBeInTheDocument();
		expect(screen.getByText('3,400')).toHaveClass('score-color');
		delete page.data.scoreTiers;
	});
});
