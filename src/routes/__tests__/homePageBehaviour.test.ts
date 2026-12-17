import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/svelte';
import { currentSeasonBosses } from '$lib/types/bossData';
import { ADDONS } from '$lib/data/addons';

// The preview chart fetches data; these tests only look at the page around it.
vi.mock('../../components/charts/bossPreviewChart.svelte', async () => ({
	default: (await import('../../components/__tests__/stubs/emptyStub.svelte')).default
}));
vi.mock('../../components/home/dashboard.svelte', async () => ({
	default: (await import('../../components/__tests__/stubs/emptyStub.svelte')).default
}));

import Page from '../+page.svelte';

const baseData = {
	session: null,
	supporter: false,
	validation: null,
	dashboard: null,
	scoreTiers: null
};

function renderHome(data: Record<string, unknown> = {}) {
	type Props = Parameters<typeof render<typeof Page>>[1];
	return render(Page, { props: { data: { ...baseData, ...data } } } as Props);
}

const caption = () => document.querySelector('.tool-preview-caption span')?.textContent ?? '';

describe('Home page boss preview rotation', () => {
	const bosses = currentSeasonBosses();

	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('rotates, and stops while paused with the button', async () => {
		expect(bosses.length).toBeGreaterThan(1);
		renderHome();
		const toggle = screen.getByRole('button', { name: 'Pause boss rotation' });
		expect(toggle).toHaveAttribute('aria-pressed', 'false');
		expect(caption()).toContain(bosses[0].name);

		await act(() => vi.advanceTimersByTime(15000));
		expect(caption()).toContain(bosses[1].name);

		await fireEvent.click(toggle);
		// The label stays the same; only aria-pressed says it is paused.
		expect(toggle).toHaveAttribute('aria-pressed', 'true');
		expect(toggle).toHaveAccessibleName('Pause boss rotation');
		await act(() => vi.advanceTimersByTime(45000));
		expect(caption()).toContain(bosses[1].name);

		await fireEvent.click(toggle);
		expect(toggle).toHaveAttribute('aria-pressed', 'false');
		await act(() => vi.advanceTimersByTime(15000));
		expect(caption()).toContain(bosses[2 % bosses.length].name);
	});

	it('holds still while the preview is hovered or focused', async () => {
		renderHome();
		const figure = document.querySelector('figure.tool-preview') as HTMLElement;

		await fireEvent.mouseEnter(figure);
		await act(() => vi.advanceTimersByTime(30000));
		expect(caption()).toContain(bosses[0].name);
		await fireEvent.mouseLeave(figure);

		const toggle = within(figure).getByRole('button');
		await fireEvent.focusIn(toggle);
		await act(() => vi.advanceTimersByTime(30000));
		expect(caption()).toContain(bosses[0].name);
		await fireEvent.focusOut(toggle, { relatedTarget: document.body });

		await act(() => vi.advanceTimersByTime(15000));
		expect(caption()).toContain(bosses[1].name);
	});

	it('skips turns while the tab is hidden', async () => {
		renderHome();
		const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
		await act(() => vi.advanceTimersByTime(30000));
		expect(caption()).toContain(bosses[0].name);
		visibility.mockRestore();
	});
});

describe('Home page dashboard states', () => {
	it('announces loading in a status region, then the failure in the same region', async () => {
		let settle: (value: null) => void = () => {};
		const pending = new Promise<null>((resolve) => (settle = resolve));
		renderHome({ session: { user: { id: 'u1' } }, dashboard: pending });

		const status = screen.getByRole('status');
		expect(status).toHaveTextContent('Loading your week…');
		expect(status).not.toHaveAttribute('aria-label');

		await act(async () => {
			settle(null);
			await pending;
		});
		expect(screen.getByRole('status')).toBe(status);
		expect(status).toHaveTextContent("Your week can't be loaded right now.");
	});
});

describe('Home page addon list', () => {
	it('links an addon that is only on GitHub instead of calling it coming soon', () => {
		renderHome();
		const githubOnly = ADDONS.filter((a) => !a.links.curseforge && !a.links.wago && a.links.github);
		expect(githubOnly.length).toBeGreaterThan(0);
		for (const addon of githubOnly) {
			const item = document
				.querySelector(`a.addon-copy[href="/addons/${addon.id}"]`)
				?.closest('li') as HTMLElement;
			const link = within(item).getByRole('link', { name: 'GitHub' });
			expect(link).toHaveAttribute('href', addon.links.github);
			expect(within(item).queryByText('Coming soon')).toBeNull();
		}
	});
});

describe('Home page styles', () => {
	// Vitest runs from the repo root; jsdom's import.meta.url is not a file URL.
	const source = readFileSync(join(process.cwd(), 'src/routes/+page.svelte'), 'utf8');
	const toRem = (value: string) =>
		value.endsWith('rem') ? parseFloat(value) : value.endsWith('px') ? parseFloat(value) / 16 : NaN;

	it('has no clamp() whose minimum is larger than its maximum', () => {
		const clamps = [...source.matchAll(/clamp\(([^,]+),[^,]+,\s*([^)]+)\)/g)];
		expect(clamps.length).toBeGreaterThan(0);
		for (const [whole, min, max] of clamps) {
			const lo = toRem(min.trim());
			const hi = toRem(max.trim());
			if (Number.isNaN(lo) || Number.isNaN(hi)) continue;
			expect(lo, whole).toBeLessThanOrEqual(hi);
		}
	});

	it('lets the reversed addons row drop to one column on phones', () => {
		const media = source.slice(source.indexOf('@media (max-width: 800px)'));
		const rule = media.slice(0, media.indexOf('}'));
		expect(rule).toContain('.tool-row--addons.tool-row--reverse');
	});
});
