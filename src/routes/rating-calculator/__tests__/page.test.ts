import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/svelte';
import { page } from '$app/state';

// Only the page's own title logic is under test; its parts have their own tests.
vi.mock('../../../components/calculator/keystoneTable.svelte', () => import('./Stub.svelte'));
vi.mock('../../../components/calculator/scoreExplanation.svelte', () => import('./Stub.svelte'));
vi.mock('../../../components/calculator/apiForm.svelte', () => import('./Stub.svelte'));
vi.mock('../../../components/calculator/goalTracker.svelte', () => import('./Stub.svelte'));
vi.mock('../../../components/calculator/teamPlanner.svelte', () => import('./Stub.svelte'));
vi.mock('../../../components/layout/footer.svelte', () => import('./Stub.svelte'));

import Page from '../+page.svelte';
import { PAGE_SEO, scoreLandingSeo } from '$lib/data/seoCopy';

describe('rating calculator page title', () => {
	const pageMock = page as unknown as { url: URL };

	afterEach(() => {
		cleanup();
		pageMock.url = new URL('http://localhost/');
	});

	function renderWith(search: string) {
		pageMock.url = new URL(`http://localhost/rating-calculator${search}`);
		const seo = scoreLandingSeo(2500);
		render(Page, {
			props: {
				data: {
					form: {} as never,
					goals: [],
					seoScore: 2500,
					seoTitle: seo.title,
					seoDescription: seo.description,
					seoKeywords: '2500 mythic+ rating'
				} as never
			}
		});
	}

	it('uses the score title while the address has the score the server used', () => {
		renderWith('?score=2500');
		expect(document.title).toBe(scoreLandingSeo(2500).title);
	});

	it('falls back to the calculator title once an import drops the score', () => {
		renderWith('?char=testchar&region=us&realm=test-realm');
		expect(document.title).toBe(PAGE_SEO.calculator.title);
	});
});
