import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import { page } from '$app/state';
import Layout from '../+layout.svelte';

vi.mock('$lib/analytics/client', () => ({
	initUsageTracking: vi.fn(),
	track: vi.fn(),
	trackArrival: vi.fn()
}));
vi.mock('$lib/ui/scoreTiers.svelte', () => ({ loadMissingScoreTiers: vi.fn() }));
vi.mock('mode-watcher', async () => ({
	ModeWatcher: (await import('../../components/__tests__/stubs/emptyStub.svelte')).default
}));
vi.mock('../../components/layout/header.svelte', async () => ({
	default: (await import('../../components/__tests__/stubs/emptyStub.svelte')).default
}));
// A marker in place of the showcase strip, so the test can see whether it rendered.
vi.mock('../../components/layout/contentShowcase.svelte', async () => ({
	default: (await import('./stubs/showcaseStub.svelte')).default
}));

const pageState = page as unknown as { data: Record<string, unknown> };

function adScript() {
	return document.head.querySelector('script[src*="adsbygoogle"]');
}

function renderLayout(supporter: boolean) {
	render(Layout, { props: { data: { supporter } as never } });
}

describe('root layout ads', () => {
	afterEach(() => {
		document.head.innerHTML = '';
		document.body.innerHTML = '';
		pageState.data = {};
	});

	it('loads the ad script and the showcase for visitors who are not supporters', () => {
		renderLayout(false);
		expect(adScript()).not.toBeNull();
		expect(screen.queryByTestId('showcase')).not.toBeNull();
	});

	it('shows no ads to supporters', () => {
		renderLayout(true);
		expect(adScript()).toBeNull();
		expect(screen.queryByTestId('showcase')).toBeNull();
	});

	it('shows no ads on pages whose load returns noAds', () => {
		// /discord/link has a one-time code in its URL, which the ad script would send to Google.
		pageState.data = { noAds: true };
		renderLayout(false);
		expect(adScript()).toBeNull();
		expect(screen.queryByTestId('showcase')).toBeNull();
	});
});
